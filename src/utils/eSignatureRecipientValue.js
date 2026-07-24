import { createExpressionPayload } from './expressionValue.js';

export const createExpressionReference = () => ({
    type: 'Expression',
    value: createExpressionPayload(),
});

export const createESignatureRecipient = (signingOrder = 1) => ({
    type: 'ESignatureRecipient',
    value: {
        recipientAuthenticationType: {
            type: 'String',
            value: 'None',
        },
        recipientAuthenticationPhoneNumber: {
            type: 'String',
            value: '',
        },
        recipientAuthenticationAccessCode: {
            type: 'String',
            value: '',
        },
        allowRecipientToProvidePhoneNumber: {
            type: 'Bool',
            value: false,
        },
        authenticationType: 'None',
        recipient: {
            type: 'Email',
            value: { type: 'String', value: '' },
        },
        recipientType: { type: 'String', value: 'Signer' },
        firstName: { type: 'String', value: '' },
        lastName: { type: 'String', value: '' },
        templateRole: { type: 'String', value: '' },
        signingOrder: { type: 'Number', value: signingOrder },
    },
});

export const getReferenceMode = (reference) => {
    if (reference?.type === 'Variable') return 'variable';
    if (reference?.type === 'Expression') return 'expression';
    if (
        ['User', 'Contact', 'Group'].includes(reference?.type)
    ) {
        return 'tenant';
    }
    return 'literal';
};

export const replaceReferenceMode = (
    reference,
    mode,
    literalType = 'String'
) => {
    if (mode === 'variable') {
        return {
            type: 'Variable',
            value: { type: 'String', value: '' },
        };
    }
    if (mode === 'expression') return createExpressionReference();
    if (mode === 'tenant') return reference;
    if (literalType === 'Email') {
        return {
            type: 'Email',
            value: { type: 'String', value: '' },
        };
    }
    return { type: 'String', value: '' };
};

export const setReferenceLiteral = (
    reference,
    value,
    literalType = 'String'
) => {
    if (literalType === 'Email') {
        return {
            ...(reference?.type === 'Email' ? reference : {}),
            type: 'Email',
            value: {
                ...(reference?.type === 'Email' &&
                reference.value?.type === 'String'
                    ? reference.value
                    : {}),
                type: 'String',
                value,
            },
        };
    }
    return {
        ...(reference || {}),
        type: 'String',
        value,
    };
};

const hasReferenceValue = (reference) => {
    if (!reference || typeof reference !== 'object') return false;
    if (reference.type === 'Expression') {
        return Boolean(reference.value?.code?.trim());
    }
    const value =
        reference.value &&
        typeof reference.value === 'object' &&
        Object.hasOwn(reference.value, 'value')
            ? reference.value.value
            : reference.value;
    return String(value ?? '').trim().length > 0;
};

export const validateESignatureRecipients = (recipients) => {
    if (!Array.isArray(recipients)) return [];
    return recipients.map((recipient) => {
        const details = recipient?.value || {};
        const errors = [];
        if (
            recipient?.type !== 'ESignatureRecipient' ||
            !hasReferenceValue(details.recipient)
        ) {
            errors.push('Recipient is required.');
        }
        if (
            details.recipient?.type === 'Email' &&
            (!hasReferenceValue(details.firstName) ||
                !hasReferenceValue(details.lastName))
        ) {
            errors.push(
                'First and last name are required for an email recipient.'
            );
        }
        const recipientType = details.recipientType?.value;
        if (
            recipientType === 'InPersonSigner' &&
            !hasReferenceValue(details.host)
        ) {
            errors.push('A host is required for an in-person signer.');
        }
        if (
            recipientType === 'InPersonSigner' &&
            ['Email', 'Variable', 'Expression'].includes(
                details.host?.type
            ) &&
            (!hasReferenceValue(details.hostFirstName) ||
                !hasReferenceValue(details.hostLastName))
        ) {
            errors.push(
                'Host first and last name are required for this host.'
            );
        }
        const authenticationType =
            details.recipientAuthenticationType?.type ===
            'Expression'
                ? 'Expression'
                : details.recipientAuthenticationType?.value ||
                  details.authenticationType ||
                  'None';
        if (
            authenticationType === 'AccessCode' &&
            !hasReferenceValue(
                details.recipientAuthenticationAccessCode
            )
        ) {
            errors.push('Access code is required.');
        }
        if (
            (authenticationType === 'SMS' ||
                (authenticationType === 'Phone' &&
                    details.allowRecipientToProvidePhoneNumber
                        ?.value !== true)) &&
            !hasReferenceValue(
                details.recipientAuthenticationPhoneNumber
            )
        ) {
            errors.push('Phone number is required.');
        }
        if (
            details.signingOrder &&
            (!Number.isInteger(Number(details.signingOrder.value)) ||
                Number(details.signingOrder.value) < 1)
        ) {
            errors.push(
                'Signing order must be a positive whole number.'
            );
        }
        return errors;
    });
};

export const normalizeESignatureRecipients = (recipients) =>
    recipients.map((recipient) => {
        const nextRecipient = structuredClone(recipient);
        const details = nextRecipient.value || {};
        if (
            details.recipientType?.type === 'String' &&
            details.recipientType.value !== 'InPersonSigner' &&
            details.recipient?.type !== 'Group'
        ) {
            delete details.host;
            delete details.hostFirstName;
            delete details.hostLastName;
        }
        if (details.firstName?.value === '') {
            delete details.firstName;
        }
        if (details.lastName?.value === '') {
            delete details.lastName;
        }
        if (details.hostFirstName?.value === '') {
            delete details.hostFirstName;
        }
        if (details.hostLastName?.value === '') {
            delete details.hostLastName;
        }
        return nextRecipient;
    });

export const updateRecipientAuthentication = (
    recipient,
    authenticationType
) => ({
    ...recipient,
    value: {
        ...recipient.value,
        authenticationType,
        recipientAuthenticationType: {
            ...(recipient.value?.recipientAuthenticationType || {
                type: 'String',
            }),
            value: authenticationType,
        },
    },
});
