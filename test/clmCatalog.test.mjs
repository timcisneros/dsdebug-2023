import assert from 'node:assert/strict';
import test from 'node:test';

import {
    fetchClmCatalog,
    normalizeCatalogItems,
} from '../src/server/clmCatalog.js';

test('catalog responses retain exact SpringCM references', () => {
    const reference = {
        type: 'Guid',
        value: { id: 'form-id', extension: true },
    };
    const items = normalizeCatalogItems({
        items: [{ label: 'Contract Form', reference }],
    });
    assert.deepEqual(items, [
        { label: 'Contract Form', reference },
    ]);
});

test('unconfigured catalogs do not perform network requests', async () => {
    const result = await fetchClmCatalog({
        kind: 'form',
        environment: {},
        fetchImplementation: () => {
            throw new Error('fetch should not run');
        },
    });
    assert.deepEqual(result, { configured: false, items: [] });
});

test('configured catalogs keep bearer credentials server-side', async () => {
    let receivedUrl;
    let receivedOptions;
    const result = await fetchClmCatalog({
        kind: 'workflow',
        query: 'Approval',
        environment: {
            DSDEBUG_CLM_CATALOG_URL:
                'https://catalog.example.test/references',
            DSDEBUG_CLM_CATALOG_TOKEN: 'server-secret',
        },
        fetchImplementation: async (url, options) => {
            receivedUrl = url;
            receivedOptions = options;
            return {
                ok: true,
                json: async () => ({
                    items: [
                        {
                            label: 'Approval',
                            reference: {
                                name: {
                                    type: 'String',
                                    value: 'Approval',
                                },
                            },
                        },
                    ],
                }),
            };
        },
    });

    assert.equal(
        receivedUrl.searchParams.get('kind'),
        'workflow'
    );
    assert.equal(
        receivedUrl.searchParams.get('query'),
        'Approval'
    );
    assert.equal(
        receivedOptions.headers.Authorization,
        'Bearer server-secret'
    );
    assert.equal(result.configured, true);
});

test('catalog URLs require HTTPS outside local development', async () => {
    await assert.rejects(
        fetchClmCatalog({
            kind: 'form',
            environment: {
                DSDEBUG_CLM_CATALOG_URL:
                    'http://catalog.example.test/references',
            },
        }),
        /must use HTTPS/
    );
});
