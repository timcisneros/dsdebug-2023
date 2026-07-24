import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createVariableDefinition,
    createVariableReference,
    isAllowedOutputVariable,
} from '../src/utils/outputVariableValue.js';

const documentVariable = {
    type: 'Xml',
    value: {
        displayType: 'Document',
        schema: { nodes: [] },
        editable: true,
    },
};

test('new output variables preserve the variable template structure', () => {
    const created = createVariableDefinition(
        documentVariable,
        'Generated_Document',
        'Document'
    );

    assert.deepEqual(created, {
        type: 'Xml',
        value: {
            displayType: 'Document',
            displayName: 'Generated_Document',
            name: 'Generated_Document',
            schema: { nodes: [] },
            editable: true,
        },
    });
    assert.deepEqual(documentVariable.value.schema, { nodes: [] });
});

test('output references use the existing SpringCM variable wrapper', () => {
    const variable = createVariableDefinition(
        documentVariable,
        'Generated_Document',
        'Document'
    );
    assert.deepEqual(createVariableReference(variable), {
        type: 'Xml',
        value: 'Generated_Document',
    });
});

test('output variable filtering uses SpringCM display types', () => {
    const variable = createVariableDefinition(
        documentVariable,
        'Generated_Document',
        'Document'
    );
    assert.equal(
        isAllowedOutputVariable(variable, {
            variableTypes: ['Document'],
        }),
        true
    );
    assert.equal(
        isAllowedOutputVariable(variable, {
            variableTypes: ['Folder'],
        }),
        false
    );
});
