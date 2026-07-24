import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createExpressionTypedValue,
    createVariableSelection,
    readTypedValue,
    replaceTypedValue,
} from '../src/utils/structuredFieldValue.js';

test('structured values preserve nested wrappers while editing literals', () => {
    const current = {
        type: 'Variable',
        value: { type: 'String', value: 'Old_Value' },
    };
    assert.deepEqual(replaceTypedValue(current, 'New_Value'), {
        type: 'Variable',
        value: { type: 'String', value: 'New_Value' },
    });
    assert.equal(readTypedValue(current), 'Old_Value');
});

test('variable update selections use the selected variable type', () => {
    const current = {
        type: 'Variable',
        value: { type: 'String', value: '' },
        extension: true,
    };
    const variable = {
        type: 'Xml',
        value: { name: 'Agreement', displayType: 'Document' },
    };
    assert.deepEqual(createVariableSelection(current, variable), {
        type: 'Variable',
        value: { type: 'Xml', value: 'Agreement' },
        extension: true,
    });
});

test('nested expressions use the observed SpringCM wrapper shape', () => {
    assert.deepEqual(createExpressionTypedValue(), {
        type: 'Expression',
        value: {
            code: '',
            returnType: 'System.Object',
            additionalCode: '',
        },
    });
});
