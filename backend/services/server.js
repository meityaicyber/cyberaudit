const crypto = require('crypto');
const { execFile } = require('child_process');
const path = require('path');
const util = require('util');

const execFilePromise = util.promisify(execFile);

const DOCKER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const EXEC_TIMEOUT_MS = 10000;
const EXEC_MAX_BUFFER = 2 * 1024 * 1024;
const MAX_LOG_OUTPUT_BYTES = 512 * 1024;
const DEFAULT_ALLOWED_CONTAINERS = Object.freeze([
    'cyber-audit-db',
    'cyber-audit-seaweedfs-master',
    'cyber-audit-seaweedfs-volume',
    'cyber-audit-seaweedfs-filer',
    'cyber-audit-backend',
    'cyber-audit-ai-pipeline',
    'cyber-audit-vllm',
    'cyber-audit-frontend',
    'cyber-audit-adminer',
    'cyber-audit-clamav',
]);

function getAllowedContainers(envValue = process.env.SERVICES_ALLOWED_CONTAINERS) {
    if (typeof envValue === 'string' && envValue.trim()) {
        return new Set(
            envValue
                .split(',')
                .map((s) => s.trim())
                .filter((s) => DOCKER_NAME_RE.test(s))
        );
    }
    return new Set(DEFAULT_ALLOWED_CONTAINERS);
}

function validateContainerName(name, allowedSet = null) {
    if (typeof name !== 'string' || !DOCKER_NAME_RE.test(name)) {
        return false;
    }
    if (allowedSet instanceof Set) {
        return allowedSet.has(name);
    }
    return true;
}

function truncateLogs(logs, maxBytes = MAX_LOG_OUTPUT_BYTES) {
    if (typeof logs !== 'string' || !logs) {
        return '';
    }
    const buf = Buffer.from(logs, 'utf8');
    if (buf.length <= maxBytes) {
        return logs;
    }
    const sliced = buf.subarray(buf.length - maxBytes).toString('utf8');
    return `[truncated older log output; showing last ${maxBytes} bytes]\n${sliced}`;
}

function sha256Buffer(value) {
    return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function isValidToken(providedToken, expectedToken) {
    if (typeof providedToken !== 'string' || typeof expectedToken !== 'string') {
        return false;
    }
    if (!providedToken || !expectedToken) {
        return false;
    }
    return crypto.timingSafeEqual(sha256Buffer(providedToken), sha256Buffer(expectedToken));
}

function extractTokenFromRequest(req) {
    const headers = req && req.headers ? req.headers : {};
    const headerToken = headers['x-dashboard-token'];
    if (typeof headerToken === 'string' && headerToken.trim()) {
        return headerToken.trim();
    }

    const authHeader = headers.authorization;
    if (typeof authHeader !== 'string') {
        return null;
    }

    if (authHeader.startsWith('Bearer ')) {
        const bearer = authHeader.slice(7).trim();
        return bearer || null;
    }

    if (authHeader.startsWith('Basic ')) {
        try {
            const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
            const sepIdx = decoded.indexOf(':');
            if (sepIdx !== -1) {
                return decoded.slice(sepIdx + 1) || null;
            }
        } catch {
            return null;
        }
    }

    return null;
}

function redactSensitiveLogs(rawLogs) {
    if (typeof rawLogs !== 'string' || !rawLogs) {
        return '';
    }
    return rawLogs
        .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
        .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, '$1[REDACTED]')
        .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/g, '$1[REDACTED]$3')
        .replace(
            /\b(SECRET_KEY|DB_PASSWORD|POSTGRES_PASSWORD|FILE_ENCRYPTION_KEY|AI_PIPELINE_API_KEY|SERVICES_DASHBOARD_TOKEN|PASSWORD|API_KEY|TOKEN)\s*([=:])\s*([^\s'"]+|'[^']*'|"[^"]*")/gi,
            '$1$2[REDACTED]'
        );
}

function getErrorLogs(logs) {
    return logs
        .split('\n')
        .filter((line) => {
            const lower = line.toLowerCase();
            return (
                lower.includes('error') ||
                lower.includes('exception') ||
                lower.includes('fail') ||
                lower.includes('502') ||
                lower.includes('504')
            );
        })
        .join('\n');
}

function createAuthMiddleware(getExpectedToken) {
    return (req, res, next) => {
        const expectedToken = getExpectedToken();
        if (!expectedToken) {
            res.status(503).send('Service dashboard authentication is not configured.');
            return;
        }

        const providedToken = extractTokenFromRequest(req);
        if (!isValidToken(providedToken, expectedToken)) {
            res.setHeader('WWW-Authenticate', 'Basic realm="Services Dashboard"');
            res.status(401).send('Unauthorized');
            return;
        }

        next();
    };
}

function securityHeadersMiddleware(req, res, next) {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.locals.cspNonce = nonce;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader(
        'Content-Security-Policy',
        [
            "default-src 'self'",
            `script-src 'self' 'nonce-${nonce}'`,
            "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
            "font-src 'self' https://cdnjs.cloudflare.com data:",
            "img-src 'self' data:",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'",
        ].join('; ')
    );
    next();
}

function createCorsMiddleware(allowedOriginsInput) {
    const origins = new Set(
        (allowedOriginsInput || ['http://127.0.0.1:8005', 'http://localhost:8005'])
            .map((o) => String(o).trim())
            .filter(Boolean)
    );
    return (req, res, next) => {
        const origin = req && req.headers ? req.headers.origin : undefined;
        if (origin) {
            const matchedOrigin = Array.from(origins).find((o) => o === origin);
            if (!matchedOrigin) {
                res.status(403).send('Cross-origin request denied.');
                return;
            }
            res.setHeader('Access-Control-Allow-Origin', matchedOrigin);
            res.setHeader('Vary', 'Origin');
            res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Authorization, X-Dashboard-Token');
        }
        if (req && req.method === 'OPTIONS') {
            res.status(204).end();
            return;
        }
        next();
    };
}

function createRateLimiter({ windowMs = 60000, maxRequests = 60, nowFn = Date.now } = {}) {
    const hits = new Map();
    return (req, res, next) => {
        const key = (req && (req.ip || (req.socket && req.socket.remoteAddress))) || 'local';
        const now = nowFn();
        const cutoff = now - windowMs;
        const recent = (hits.get(key) || []).filter((ts) => ts > cutoff);
        if (recent.length >= maxRequests) {
            res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
            res.status(429).send('Too many requests.');
            return;
        }
        recent.push(now);
        hits.set(key, recent);
        next();
    };
}

async function listContainers(execFn = execFilePromise, allowedSet = getAllowedContainers()) {
    const { stdout } = await execFn(
        'docker',
        ['ps', '-a', '--format', '{{.Names}}|{{.State}}|{{.Status}}'],
        { timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER }
    );
    return stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
            const [name, state, status] = line.split('|');
            return { name, state, status };
        })
        .filter((c) => validateContainerName(c.name, allowedSet));
}

async function hasRecentErrors(containerName, execFn = execFilePromise, allowedSet = getAllowedContainers()) {
    if (!validateContainerName(containerName, allowedSet)) {
        return false;
    }
    try {
        const { stdout, stderr } = await execFn(
            'docker',
            ['logs', '--tail', '50', containerName],
            { timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER }
        );
        const errorLogs = getErrorLogs((stderr || '') + (stdout || ''));
        return errorLogs.trim().length > 0;
    } catch {
        return false;
    }
}

function createApp(options = {}) {
    const express = require('express');
    const execFn = options.execFn || execFilePromise;
    const getExpectedToken = options.getExpectedToken || (() => process.env.SERVICES_DASHBOARD_TOKEN || '');
    const allowedSet = options.allowedContainers || getAllowedContainers();
    const allowedOrigins = options.allowedOrigins || (process.env.SERVICES_DASHBOARD_ALLOWED_ORIGINS || '').split(',').filter(Boolean);

    const app = express();
    app.disable('x-powered-by');
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, 'views'));

    app.use(securityHeadersMiddleware);
    app.use(createCorsMiddleware(allowedOrigins.length ? allowedOrigins : undefined));
    app.use(createRateLimiter(options.rateLimit));
    app.use(createAuthMiddleware(getExpectedToken));

    app.get('/', async (req, res) => {
        try {
            const containers = await listContainers(execFn, allowedSet);
            await Promise.all(
                containers.map(async (container) => {
                    container.hasError = await hasRecentErrors(container.name, execFn, allowedSet);
                })
            );
            res.render('index', { containers, cspNonce: res.locals.cspNonce });
        } catch (err) {
            console.error('Error fetching services:', err.message);
            res.status(500).send('Unable to fetch service status.');
        }
    });

    app.get('/logs/:containerName', async (req, res) => {
        const containerName = req.params.containerName;
        if (!validateContainerName(containerName, allowedSet)) {
            res.status(400).send('Invalid or unauthorized container name.');
            return;
        }

        const filter = req.query.filter === 'errors';

        try {
            const containers = await listContainers(execFn, allowedSet);
            const exists = containers.some((c) => c.name === containerName);
            if (!exists) {
                res.status(404).send('Container not found.');
                return;
            }

            const { stdout, stderr } = await execFn(
                'docker',
                ['logs', '--tail', '500', containerName],
                { timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER }
            );
            let logs = redactSensitiveLogs((stderr || '') + (stdout || ''));
            if (filter) {
                logs = getErrorLogs(logs);
            }
            logs = truncateLogs(logs);
            res.render('logs', { containerName, logs, filter, cspNonce: res.locals.cspNonce });
        } catch (err) {
            console.error('Error fetching logs for container:', containerName, err.message);
            res.status(500).send('Unable to fetch container logs.');
        }
    });

    return app;
}

if (require.main === module) {
    const port = Number(process.env.PORT || 8005);
    const host = process.env.HOST || '127.0.0.1';
    const isLoopbackHost = host === '127.0.0.1' || host === '::1' || host === 'localhost';
    if (!isLoopbackHost && process.env.ALLOW_REMOTE_DASHBOARD !== 'true') {
        console.error(`Refusing to bind service dashboard to non-loopback host "${host}" without ALLOW_REMOTE_DASHBOARD=true.`);
        process.exit(1);
    }
    if (!process.env.SERVICES_DASHBOARD_TOKEN) {
        console.error('Refusing to start service dashboard without SERVICES_DASHBOARD_TOKEN configured.');
        process.exit(1);
    }
    const app = createApp();
    app.listen(port, host, () => {
        console.log(`Service dashboard running at http://${host}:${port}`);
    });
}

module.exports = {
    createApp,
    createAuthMiddleware,
    createCorsMiddleware,
    createRateLimiter,
    DEFAULT_ALLOWED_CONTAINERS,
    extractTokenFromRequest,
    getAllowedContainers,
    getErrorLogs,
    hasRecentErrors,
    isValidToken,
    listContainers,
    redactSensitiveLogs,
    securityHeadersMiddleware,
    truncateLogs,
    validateContainerName,
};
