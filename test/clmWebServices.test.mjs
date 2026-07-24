import assert from 'node:assert/strict';
import test from 'node:test';

import {
    normalizeClmWebServiceResult,
    requestClmWebServices,
} from '../src/server/clmWebServices.js';

test('web-service responses preserve official WSDL method contracts', () => {
    assert.deepEqual(
        normalizeClmWebServiceResult('methods', {
            success: true,
            wsdl: { Id: '1', Name: 'Example', Url: 'https://example.test' },
            methods: [
                {
                    Name: 'Execute',
                    Parameters: [{ Name: 'value', Type: 'string' }],
                },
            ],
        }),
        {
            wsdl: {
                Id: '1',
                Name: 'Example',
                Url: 'https://example.test',
            },
            methods: [
                {
                    Name: 'Execute',
                    Parameters: [{ Name: 'value', Type: 'string' }],
                },
            ],
        }
    );
});

test('web-service adapter remains inert when it is not configured', async () => {
    assert.deepEqual(
        await requestClmWebServices({
            action: 'list',
            environment: {},
        }),
        { configured: false }
    );
});

test('direct web-service requests use the official allowlisted paths', async () => {
    let request;
    await requestClmWebServices({
        action: 'methods',
        wsdl: { Id: 'wsdl-id', Name: 'Example' },
        environment: {
            DSDEBUG_CLM_DESIGNER_URL:
                'https://tenant.example/atlas/workflow/designer',
        },
        fetchImplementation: async (url, options) => {
            request = { url: String(url), options };
            return {
                ok: true,
                json: async () => ({
                    success: true,
                    wsdl: { Id: 'wsdl-id', Name: 'Example' },
                    methods: [],
                }),
            };
        },
    });
    const url = new URL(request.url);
    assert.equal(
        url.pathname,
        '/atlas/workflow/designer/getWsdlMethods'
    );
    assert.equal(url.searchParams.get('Id'), 'wsdl-id');
    assert.equal(request.options.method, 'GET');
});
