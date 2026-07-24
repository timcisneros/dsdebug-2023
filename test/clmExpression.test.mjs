import assert from 'node:assert/strict';
import test from 'node:test';
import {
    compileClmExpression,
    normalizeExpressionCompileResult,
} from '../src/server/clmExpression.js';

const expression = {
    code: 'return true;',
    returnType: 'System.Object',
    additionalCode: '',
};

test('expression compilation uses the bundled local compiler by default', async () => {
    let requestedUrl;
    const result = await compileClmExpression({
        expression,
        environment: {},
        fetchImplementation: async (url) => {
            requestedUrl = String(url);
            return {
                ok: true,
                json: async () => ({ success: true }),
            };
        },
    });
    assert.equal(
        requestedUrl,
        'http://127.0.0.1:5055/expression'
    );
    assert.deepEqual(result, {
        configured: true,
        success: true,
        output: '',
    });
});

test('expression compilation forwards the exact payload and server-only credentials', async () => {
    let request;
    const result = await compileClmExpression({
        expression,
        environment: {
            DSDEBUG_CLM_EXPRESSION_URL:
                'https://uat.example.com/atlas/workflow/designer/expression',
            DSDEBUG_CLM_EXPRESSION_COOKIE: 'session=secret',
            DSDEBUG_CLM_EXPRESSION_CSRF_TOKEN: 'csrf',
        },
        fetchImplementation: async (url, options) => {
            request = { url: String(url), options };
            return {
                ok: true,
                json: async () => ({ success: true }),
            };
        },
    });

    assert.deepEqual(result, {
        configured: true,
        success: true,
        output: '',
    });
    assert.equal(request.options.body, JSON.stringify(expression));
    assert.equal(request.options.headers.Cookie, 'session=secret');
    assert.equal(request.options.headers['X-CSRF-Token'], 'csrf');
});

test('expression compiler errors remain visible as output', () => {
    assert.deepEqual(
        normalizeExpressionCompileResult({
            success: false,
            error: 'CS1002: ; expected',
        }),
        {
            success: false,
            output: 'CS1002: ; expected',
        }
    );
});
