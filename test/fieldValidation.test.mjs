import assert from 'node:assert/strict';
import test from 'node:test';

import {
    hasFieldValue,
    hasRequiredValue,
} from '../src/utils/fieldValidation.js';

test('expression validation uses code rather than return-type metadata', () => {
    assert.equal(
        hasRequiredValue({
            code: '',
            returnType: 'System.Object',
            additionalCode: '',
        }),
        false
    );
    assert.equal(
        hasRequiredValue({
            code: 'return true;',
            returnType: 'System.Object',
            additionalCode: '',
        }),
        true
    );
});

test('recipient validation requires each configured recipient identity', () => {
    const field = {
        config: { control: { kind: 'esignatureRecipients' } },
    };
    assert.equal(
        hasFieldValue(field, [
            {
                type: 'ESignatureRecipient',
                value: {
                    recipient: { type: 'String', value: '' },
                    recipientType: {
                        type: 'String',
                        value: 'Signer',
                    },
                },
            },
        ]),
        false
    );
    assert.equal(
        hasFieldValue(field, [
            {
                type: 'ESignatureRecipient',
                value: {
                    recipient: {
                        type: 'String',
                        value: 'person@example.com',
                    },
                },
            },
        ]),
        true
    );
});

test('child workflow validation follows its name reference', () => {
    const field = {
        config: { control: { kind: 'childWorkflow' } },
    };
    assert.equal(
        hasFieldValue(field, {
            name: {
                type: 'Expression',
                value: {
                    code: '',
                    returnType: 'System.Object',
                },
            },
        }),
        false
    );
});
