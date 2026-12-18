const test = require('node:test');
const assert = require('node:assert/strict');

const {
    createApp,
    createAuthMiddleware,
    createCorsMiddleware,
    createRateLimiter,
    extractTokenFromRequest,
    getAllowedContainers,
    hasRecentErrors,
    isValidToken,
    listContainers,
    redactSensitiveLogs,
    securityHeadersMiddleware,
    truncateLogs,
    validateContainerName,
} = require('../server');

test('validateContainerName rejects command injection and malformed names', () => {
    const malicious = [
        '',
        '   ',
        'web; id',
        'web && whoami',
        'web|cat /etc/passwd',
        '$(id)',
        '`whoami`',
        '../secret',
        '-flag-injection',
        'a'.repeat(129),
        null,
        undefined,
    ];

    for (const name of malicious) {
        assert.equal(validateContainerName(name), false, `Expected rejection for ${String(name)}`);
    }

    assert.equal(validateContainerName('cyber-audit-backend'), true);
    assert.equal(validateContainerName('postgres_16.1'), true);
});

test('isValidToken uses constant-time comparison and rejects empty/wrong tokens', () => {
    assert.equal(isValidToken('super-secret-token', 'super-secret-token'), true);
    assert.equal(isValidToken('wrong-token', 'super-secret-token'), false);
    assert.equal(isValidToken('', 'super-secret-token'), false);
    assert.equal(isValidToken('super-secret-token', ''), false);
    assert.equal(isValidToken(null, 'super-secret-token'), false);
});

test('extractTokenFromRequest supports Bearer, Basic, and X-Dashboard-Token headers', () => {
    assert.equal(
        extractTokenFromRequest({ headers: { authorization: 'Bearer tok-123' } }),
        'tok-123'
    );
    assert.equal(
        extractTokenFromRequest({ headers: { 'x-dashboard-token': 'tok-456' } }),
        'tok-456'
    );
    const basic = Buffer.from('admin:tok-789').toString('base64');
    assert.equal(
        extractTokenFromRequest({ headers: { authorization: `Basic ${basic}` } }),
        'tok-789'
    );
    assert.equal(extractTokenFromRequest({ headers: {} }), null);
});

test('createAuthMiddleware fails closed when unconfigured and rejects invalid tokens', () => {
    function makeRes() {
        return {
            statusCode: 200,
            body: null,
            headers: {},
            setHeader(k, v) { this.headers[k] = v; },
            status(code) { this.statusCode = code; return this; },
            send(msg) { this.body = msg; return this; },
        };
    }

    const unconfigured = createAuthMiddleware(() => '');
    const res503 = makeRes();
    let nextCalled = false;
    unconfigured({ headers: {} }, res503, () => { nextCalled = true; });
    assert.equal(res503.statusCode, 503);
    assert.equal(nextCalled, false);

    const configured = createAuthMiddleware(() => 'valid-secret');
    const res401 = makeRes();
    configured({ headers: { authorization: 'Bearer wrong' } }, res401, () => { nextCalled = true; });
    assert.equal(res401.statusCode, 401);
    assert.equal(nextCalled, false);

    const resOk = makeRes();
    configured({ headers: { authorization: 'Bearer valid-secret' } }, resOk, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
});

test('securityHeadersMiddleware sets CSP nonce and hardening headers', () => {
    const res = {
        locals: {},
        headers: {},
        setHeader(k, v) { this.headers[k] = v; },
    };
    let nextCalled = false;
    securityHeadersMiddleware({}, res, () => { nextCalled = true; });

    assert.equal(nextCalled, true);
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(res.headers['X-Frame-Options'], 'DENY');
    assert.equal(res.headers['Referrer-Policy'], 'no-referrer');
    assert.ok(res.locals.cspNonce.length > 10);
    assert.ok(res.headers['Content-Security-Policy'].includes(`nonce-${res.locals.cspNonce}`));
});

test('redactSensitiveLogs strips tokens, passwords, and DB credentials', () => {
    const raw = [
        'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def',
        'DATABASE_URL=postgresql+asyncpg://postgres:MySecretPass@postgres:5432/cyber_audit',
        'SECRET_KEY=supersecretvalue',
        'Normal INFO log line',
    ].join('\n');

    const redacted = redactSensitiveLogs(raw);
    assert.ok(!redacted.includes('eyJhbGciOiJIUzI1NiJ9'));
    assert.ok(!redacted.includes('MySecretPass'));
    assert.ok(!redacted.includes('supersecretvalue'));
    assert.ok(redacted.includes('[REDACTED]'));
    assert.ok(redacted.includes('Normal INFO log line'));
});

test('listContainers and hasRecentErrors use argv execution without shell interpolation', async () => {
    const calls = [];
    const mockExec = async (bin, args) => {
        calls.push([bin, args]);
        if (args[0] === 'ps') {
            return { stdout: 'cyber-audit-backend|running|Up 2m\nbad;name|running|Up 1m\n', stderr: '' };
        }
        return { stdout: 'INFO ok', stderr: '' };
    };

    const containers = await listContainers(mockExec);
    assert.equal(containers.length, 1);
    assert.equal(containers[0].name, 'cyber-audit-backend');
    assert.equal(await hasRecentErrors('bad;name', mockExec), false);
    assert.equal(await hasRecentErrors('unrelated-container', mockExec), false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'docker');
});

test('validateContainerName enforces strict service allowlist when provided', () => {
    const allowed = getAllowedContainers('cyber-audit-backend,cyber-audit-db');
    assert.equal(validateContainerName('cyber-audit-backend', allowed), true);
    assert.equal(validateContainerName('arbitrary-container', allowed), false);
});

test('createCorsMiddleware blocks untrusted origins and allows trusted origins', () => {
    const cors = createCorsMiddleware(['http://127.0.0.1:8005']);
    const makeRes = () => ({
        statusCode: 200,
        headers: {},
        body: '',
        setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        send(msg) { this.body = msg; return this; },
        end() { return this; },
    });

    let nextCalled = false;
    const blockedRes = makeRes();
    cors({ headers: { origin: 'https://evil.example' }, method: 'GET' }, blockedRes, () => { nextCalled = true; });
    assert.equal(blockedRes.statusCode, 403);
    assert.equal(nextCalled, false);

    const allowedRes = makeRes();
    cors({ headers: { origin: 'http://127.0.0.1:8005' }, method: 'GET' }, allowedRes, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(allowedRes.headers['Access-Control-Allow-Origin'], 'http://127.0.0.1:8005');
});

test('createRateLimiter enforces request ceiling with 429', () => {
    let now = 1000;
    const limiter = createRateLimiter({ windowMs: 10000, maxRequests: 2, nowFn: () => now });
    const makeRes = () => ({
        statusCode: 200,
        headers: {},
        body: '',
        setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        send(msg) { this.body = msg; return this; },
    });

    let passCount = 0;
    limiter({ ip: '127.0.0.1' }, makeRes(), () => { passCount += 1; });
    limiter({ ip: '127.0.0.1' }, makeRes(), () => { passCount += 1; });
    const throttled = makeRes();
    limiter({ ip: '127.0.0.1' }, throttled, () => { passCount += 1; });

    assert.equal(passCount, 2);
    assert.equal(throttled.statusCode, 429);
    assert.equal(throttled.headers['Retry-After'], '10');
});

test('truncateLogs limits log size cleanly', () => {
    const big = 'A'.repeat(1024);
    const truncated = truncateLogs(big, 128);
    assert.ok(truncated.includes('truncated older log output'));
    assert.ok(truncated.length < big.length);
});

test('Express app rejects unauthenticated and unauthorized log requests and renders redacted logs when authorized', async () => {
    const app = createApp({
        getExpectedToken: () => 'super-secret-dashboard-token',
        allowedContainers: new Set(['cyber-audit-backend']),
        execFn: async (bin, args) => {
            if (args[0] === 'ps') {
                return { stdout: 'cyber-audit-backend|running|Up 5m\nother-service|running|Up 5m\n', stderr: '' };
            }
            return { stdout: 'INFO ok\nSECRET_KEY=topsecret123\n', stderr: '' };
        },
    });

    // Test route middleware stack directly without binding a network socket if sandbox restricts sockets
    const invokeRoute = (method, urlPath, headers = {}) =>
        new Promise((resolve, reject) => {
            const chunks = [];
            const req = {
                method,
                url: urlPath,
                originalUrl: urlPath,
                headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
                socket: { remoteAddress: '127.0.0.1' },
                unpipe() {},
                resume() {},
            };
            const res = {
                statusCode: 200,
                locals: {},
                headers: {},
                setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
                getHeader(k) { return this.headers[k.toLowerCase()]; },
                removeHeader(k) { delete this.headers[k.toLowerCase()]; },
                writeHead(code) { this.statusCode = code; return this; },
                write(chunk) { chunks.push(Buffer.from(chunk)); return true; },
                end(chunk) {
                    if (chunk) chunks.push(Buffer.from(chunk));
                    this.body = Buffer.concat(chunks).toString('utf8');
                    resolve(this);
                },
            };
            app.handle(req, res, reject);
        });

    const unauth = await invokeRoute('GET', '/');
    assert.equal(unauth.statusCode, 401);

    const invalidToken = await invokeRoute('GET', '/', { Authorization: 'Bearer wrong-token' });
    assert.equal(invalidToken.statusCode, 401);

    const badContainer = await invokeRoute('GET', '/logs/other-service', {
        Authorization: 'Bearer super-secret-dashboard-token',
    });
    assert.equal(badContainer.statusCode, 400);

    const injContainer = await invokeRoute('GET', '/logs/cyber-audit-backend;id', {
        Authorization: 'Bearer super-secret-dashboard-token',
    });
    assert.equal(injContainer.statusCode, 400);

    const okLogs = await invokeRoute('GET', '/logs/cyber-audit-backend', {
        Authorization: 'Bearer super-secret-dashboard-token',
    });
    assert.equal(okLogs.statusCode, 200);
    assert.ok(!okLogs.body.includes('topsecret123'));
    assert.ok(okLogs.body.includes('[REDACTED]'));
});
