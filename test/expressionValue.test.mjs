import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createExpressionPayload,
    normalizeExpressionPayload,
    validateExpressionPayload,
} from '../src/utils/expressionValue.js';

test('expression payloads use the exact CLM wrapper defaults', () => {
    assert.deepEqual(createExpressionPayload(), {
        code: '',
        returnType: 'System.Object',
        additionalCode: '',
    });
    assert.deepEqual(
        normalizeExpressionPayload({
            type: 'Expression',
            value: {
                code: 'return true;',
                returnType: 'System.Boolean',
                vendorExtension: 42,
            },
        }),
        {
            code: 'return true;',
            returnType: 'System.Boolean',
            additionalCode: '',
            vendorExtension: 42,
        }
    );
});

test('expression validation preserves extensibility but checks CLM fields', () => {
    assert.equal(
        validateExpressionPayload({
            code: 'return "ok";',
            returnType: 'System.String',
            additionalCode: '',
            futureProperty: true,
        }),
        null
    );
    assert.match(
        validateExpressionPayload({ code: true }),
        /string 'code'/
    );
    assert.match(
        validateExpressionPayload({
            code: '',
            additionalCode: false,
        }),
        /additionalCode/
    );
});

