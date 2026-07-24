import assert from 'node:assert/strict';
import test from 'node:test';

import {
    appendSchemaPath,
    createSchemaVariableReference,
    flattenVariableSelections,
} from '../src/utils/variableSchema.js';

test('schema paths use SpringCM element and attribute notation', () => {
    assert.equal(
        appendSchemaPath('Params.Document', 'Name', 'element'),
        'Params.Document.Name'
    );
    assert.equal(
        appendSchemaPath('Params.Document', 'Id', 'attribute'),
        'Params.Document.!Id'
    );
});

test('schema-aware selections retain the root variable serialized type', () => {
    const variable = {
        type: 'Xml',
        value: {
            name: 'Params',
            displayName: 'Params',
            displayType: 'CustomXml',
            schema: {
                nodes: [
                    {
                        name: 'Document',
                        type: 'element',
                        nodes: [
                            {
                                name: 'Id',
                                type: 'attribute',
                            },
                        ],
                    },
                ],
            },
        },
    };
    const selections = flattenVariableSelections([variable]);
    assert.deepEqual(
        selections.map(({ value, type, schemaNode }) => ({
            value,
            type,
            schemaNode,
        })),
        [
            { value: 'Params', type: 'Xml', schemaNode: false },
            {
                value: 'Params.Document',
                type: 'Xml',
                schemaNode: true,
            },
            {
                value: 'Params.Document.!Id',
                type: 'Xml',
                schemaNode: true,
            },
        ]
    );
    assert.deepEqual(
        createSchemaVariableReference(selections[2]),
        {
            type: 'Variable',
            value: {
                type: 'Xml',
                value: 'Params.Document.!Id',
            },
        }
    );
});
