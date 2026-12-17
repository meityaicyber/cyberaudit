const test = require('node:test');
const assert = require('node:assert/strict');

const {
    createAuthMiddleware,
    extractTokenFromRequest,
    hasRecentErrors,
    isValidToken,
    listContainers,
    redactSensitiveLogs,
    securityHeadersMiddleware,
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
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'docker');
});
