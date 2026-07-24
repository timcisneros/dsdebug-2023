import assert from 'node:assert/strict';
import test from 'node:test';

import {
    importClmVariableSchema,
    parseSchema,
} from '../src/server/clmBrowserSchema.js';

test('CLM schema responses require a schema nodes array', () => {
    assert.deepEqual(
        parseSchema(
            JSON.stringify({
                nodes: [
                    {
                        name: 'Root',
                        type: 'element',
                        dataType: 'string',
                    },
                ],
            })
        ),
        {
            nodes: [
                {
                    name: 'Root',
                    type: 'element',
                    dataType: 'string',
                },
            ],
        }
    );
    assert.throws(
        () => parseSchema('{}'),
        /nodes array/
    );
});

test('schema imports reject unsupported actions before browser access', async () => {
    await assert.rejects(
        importClmVariableSchema({
            action: 'unknown',
            debugUrl: 'http://127.0.0.1:9223',
        }),
        /Unsupported schema action/
    );
    await assert.rejects(
        importClmVariableSchema({
            action: 'tenant',
            uid: 'id',
            displayType: 'CustomXml',
            debugUrl: 'http://127.0.0.1:9223',
        }),
        /document or folder/
    );
});
