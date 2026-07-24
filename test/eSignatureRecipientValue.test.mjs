import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createESignatureRecipient,
    getReferenceMode,
    normalizeESignatureRecipients,
    replaceReferenceMode,
    setReferenceLiteral,
    updateRecipientAuthentication,
    validateESignatureRecipients,
} from '../src/utils/eSignatureRecipientValue.js';

test('new recipients use the observed SpringCM recipient structure', () => {
    const recipient = createESignatureRecipient(2);
    assert.equal(recipient.type, 'ESignatureRecipient');
    assert.deepEqual(recipient.value.recipient, {
        type: 'Email',
        value: { type: 'String', value: '' },
    });
    assert.equal(recipient.value.recipientType.value, 'Signer');
    assert.equal(recipient.value.signingOrder.type, 'Number');
    assert.equal(recipient.value.signingOrder.value, 2);
    assert.equal(
        recipient.value.recipientAuthenticationType.value,
        'None'
    );
});

test('recipient literals use the official Email/String wrapper', () => {
    assert.deepEqual(
        setReferenceLiteral(undefined, 'person@example.com', 'Email'),
        {
            type: 'Email',
            value: {
                type: 'String',
                value: 'person@example.com',
            },
        }
    );
    assert.deepEqual(
        replaceReferenceMode(undefined, 'literal', 'Email'),
        {
            type: 'Email',
            value: { type: 'String', value: '' },
        }
    );
    assert.equal(
        getReferenceMode({
            type: 'User',
            value: { type: 'Guid', value: 'user-id' },
        }),
        'tenant'
    );
});

test('recipient reference modes use exact typed wrappers', () => {
    const expression = replaceReferenceMode(
        { type: 'String', value: 'person@example.com' },
        'expression'
    );
    assert.equal(getReferenceMode(expression), 'expression');
    assert.deepEqual(expression, {
        type: 'Expression',
        value: {
            code: '',
            returnType: 'System.Object',
            additionalCode: '',
        },
    });

    assert.deepEqual(
        replaceReferenceMode(expression, 'variable'),
        {
            type: 'Variable',
            value: { type: 'String', value: '' },
        }
    );
});

test('authentication updates preserve imported recipient extensions', () => {
    const recipient = {
        ...createESignatureRecipient(),
        extension: { source: 'import' },
    };
    const updated = updateRecipientAuthentication(
        recipient,
        'AccessCode'
    );
    assert.deepEqual(updated.extension, { source: 'import' });
    assert.equal(updated.value.authenticationType, 'AccessCode');
    assert.equal(
        updated.value.recipientAuthenticationType.value,
        'AccessCode'
    );
});

test('recipient validation follows official conditional requirements', () => {
    const recipient = createESignatureRecipient();
    assert.deepEqual(validateESignatureRecipients([recipient]), [
        [
            'Recipient is required.',
            'First and last name are required for an email recipient.',
        ],
    ]);

    recipient.value.recipient.value.value = 'person@example.com';
    recipient.value.firstName.value = 'First';
    recipient.value.lastName.value = 'Last';
    recipient.value.recipientAuthenticationType.value = 'Phone';
    recipient.value.authenticationType = 'Phone';
    assert.deepEqual(validateESignatureRecipients([recipient]), [
        ['Phone number is required.'],
    ]);
    recipient.value.allowRecipientToProvidePhoneNumber.value = true;
    assert.deepEqual(validateESignatureRecipients([recipient]), [[]]);
});

test('recipient normalization preserves extensions and removes only official transient empty names and stale host details', () => {
    const recipient = createESignatureRecipient();
    recipient.value.extension = { source: 'import' };
    recipient.value.host = {
        type: 'Email',
        value: { type: 'String', value: 'host@example.com' },
    };
    recipient.value.hostFirstName = { type: 'String', value: '' };
    recipient.value.hostLastName = { type: 'String', value: '' };
    const [normalized] = normalizeESignatureRecipients([recipient]);
    assert.deepEqual(normalized.value.extension, {
        source: 'import',
    });
    assert.equal(normalized.value.host, undefined);
    assert.equal(normalized.value.firstName, undefined);
    assert.equal(recipient.value.firstName.value, '');
});
