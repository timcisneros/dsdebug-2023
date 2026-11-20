import assert from 'node:assert/strict';
import test from 'node:test';
import { readServiceResponse, serviceErrorMessage, serviceFailure } from '../src/utils/serviceErrors.js';
import { loadExpressionAnalysis } from '../src/utils/loadExpressionAnalysis.js';
import { loadTraceNames } from '../src/utils/loadTraceNames.js';
import traceHandler from '../pages/api/trace/expressions.js';
import traceNamesHandler from '../pages/api/trace/names.js';
import expressionHandler from '../pages/api/clm/expression.js';
import catalogHandler from '../pages/api/clm/catalog.js';
import schemaHandler from '../pages/api/clm/schema.js';
import webServicesHandler from '../pages/api/clm/web-services.js';

const internalError = 'Run pnpm compiler:build; dotnet ENOENT; DSDEBUG_CLM_EXPRESSION_URL; /private/build/stack';
const invoke = async (handler, request) => {
    const response = {
        setHeader() {},
        status(status) { this.statusCode = status; return this; },
        json(body) { this.body = body; return this; },
    };
    await handler({ headers: {}, query: {}, ...request }, response);
    return response;
};
const withEnvironment = async (values, run) => {
    const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
    try {
        for (const [key, value] of Object.entries(values)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        await run();
    } finally {
        for (const [key, value] of Object.entries(before)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
};

test('public service errors cannot expose response bodies, parser errors or process details', async () => {
    for (const fallback of ['TRACE_UNAVAILABLE', 'TRACE_NAMES_UNAVAILABLE', 'EXPRESSION_UNAVAILABLE', 'CATALOG_UNAVAILABLE', 'SCHEMA_UNAVAILABLE', 'WEB_SERVICES_UNAVAILABLE']) {
        const expected = serviceErrorMessage(null, fallback);
        for (const payload of [{ error: internalError }, { code: 'ENOENT', error: internalError }, null]) {
            await assert.rejects(readServiceResponse({ ok: false, json: async () => payload }, fallback), { message: expected });
        }
        await assert.rejects(readServiceResponse({ ok: false, json: async () => { throw new SyntaxError(internalError); } }, fallback), { message: expected });
        assert.equal(serviceErrorMessage(new Error(internalError), fallback), expected);
    }
    await assert.rejects(readServiceResponse({ ok: false, json: async () => ({ code: 'TRACE_LIMIT', error: internalError }) }, 'TRACE_UNAVAILABLE'), {
        message: serviceErrorMessage(null, 'TRACE_LIMIT'),
    });
    const diagnostics = { configured: true, success: false, output: 'CS1002: ; expected' };
    assert.deepEqual(await readServiceResponse({ ok: true, json: async () => diagnostics }, 'EXPRESSION_UNAVAILABLE'), diagnostics);
});

test('name matching failures stay sanitized for UI and console callers and remain retryable', async (t) => {
    let attempt = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        attempt++;
        if (attempt === 1) throw new Error(internalError);
        if (attempt === 2) return { ok: false, json: async () => ({ error: internalError }) };
        return { ok: true, json: async () => ({ results: [] }) };
    });
    for (let i = 0; i < 3; i++) await assert.rejects(loadTraceNames(['NameFailureTest']), {
        message: serviceErrorMessage(null, 'TRACE_NAMES_UNAVAILABLE'),
    });
    assert.equal(attempt, 3);
    await withEnvironment({ PATH: '/tmp/dsdebug-nonexistent-tool-path' }, async () => {
        const response = await invoke(traceNamesHandler, { method: 'POST', body: { names: ['NameFailureTest'] } });
        assert.equal(response.statusCode, 503);
        assert.deepEqual(response.body, serviceFailure('TRACE_NAMES_UNAVAILABLE'));
    });
    await withEnvironment({ DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: 'true' }, async () => {
        const response = await invoke(traceNamesHandler, { method: 'POST', body: { names: ['é', 'e\u0301'] } });
        assert.equal(response.statusCode, 503);
        assert.deepEqual(response.body, serviceFailure('TRACE_NAMES_UNAVAILABLE'));
    });
});

test('tracer loader sanitizes network and malformed-response failures for both UI and console callers', async (t) => {
    let attempt = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        attempt++;
        if (attempt === 1) throw new Error(internalError);
        if (attempt === 2) return { ok: false, json: async () => ({ error: internalError }) };
        return { ok: true, json: async () => ({ results: [] }) };
    });
    const requests = [{ code: 'return GetVariableValue("ServiceFailureTest");', additionalCode: '' }];
    for (let i = 0; i < 3; i++) {
        await assert.rejects(loadExpressionAnalysis(requests), { message: serviceErrorMessage(null, 'TRACE_UNAVAILABLE') });
    }
    assert.equal(attempt, 3, 'Failures must not be cached as successful analysis.');
});

test('trace API reports analyzer unavailability without a development command', async () => {
    await withEnvironment({ PATH: '/tmp/dsdebug-nonexistent-tool-path' }, async () => {
        const response = await invoke(traceHandler, { method: 'POST', body: { expressions: [{ code: 'return 1;', additionalCode: '' }] } });
        assert.equal(response.statusCode, 503);
        assert.deepEqual(response.body, serviceFailure('TRACE_UNAVAILABLE'));
    });
});

const clmEndpoints = [
    [expressionHandler, { method: 'POST', body: { code: 'return 1;' } }, 'EXPRESSION_UNAVAILABLE'],
    [catalogHandler, { method: 'GET', query: { kind: 'document' } }, 'CATALOG_UNAVAILABLE'],
    [schemaHandler, { method: 'POST', body: { action: 'xml', xml: '<root />' } }, 'SCHEMA_UNAVAILABLE'],
    [webServicesHandler, { method: 'GET' }, 'WEB_SERVICES_UNAVAILABLE'],
];
const bridgeSettings = (url) => ({
    DSDEBUG_CLM_EXPRESSION_URL: url,
    DSDEBUG_CLM_CATALOG_URL: url,
    DSDEBUG_CLM_CATALOG_BROWSER_URL: url,
    DSDEBUG_CLM_WEB_SERVICES_URL: url,
});

test('every CLM API suppresses internal configuration failures', async () => {
    await withEnvironment(bridgeSettings('http://nonlocal.invalid/'), async () => {
        for (const [handler, request, code] of clmEndpoints) {
            const response = await invoke(handler, request);
            assert.equal(response.statusCode, 502);
            assert.deepEqual(response.body, serviceFailure(code));
        }
    });
});

test('every CLM API suppresses raw transport failures while expression diagnostics remain available', async (t) => {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error(internalError); });
    await withEnvironment(bridgeSettings('http://127.0.0.1:5055/'), async () => {
        for (const [handler, request, code] of clmEndpoints) {
            const response = await invoke(handler, request);
            assert.equal(response.statusCode, 502);
            assert.deepEqual(response.body, serviceFailure(code));
        }
        assert.equal(fetchMock.mock.callCount(), 4);
        fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ success: false, error: 'CS1002: ; expected' }) }));
        const response = await invoke(expressionHandler, { method: 'POST', body: { code: 'return 1' } });
        assert.equal(response.statusCode, 200);
        assert.deepEqual(response.body, { configured: true, success: false, output: 'CS1002: ; expected' });
    });
});
