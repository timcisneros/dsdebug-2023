import { useState } from 'react';
import {
    Box,
    Button,
    Checkbox,
    Dialog,
    Flex,
    Input,
    NativeSelect,
    Portal,
    Text,
} from '@chakra-ui/react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import { useWorkflowMetadata } from '../../contexts/NodeContext';
import ExpressionBuilder from './ExpressionBuilder';
import { FieldAnchor, useFieldPath } from './FieldNavigation';
import TenantCatalogSearch from './TenantCatalogSearch';
import {
    createESignatureRecipient,
    getReferenceMode,
    normalizeESignatureRecipients,
    replaceReferenceMode,
    setReferenceLiteral,
    updateRecipientAuthentication,
    validateESignatureRecipients,
} from '../../utils/eSignatureRecipientValue';

const readReferenceValue = (reference) => {
    if (reference?.type === 'Expression') {
        return reference.value?.code || '';
    }
    if (reference?.type === 'Variable') {
        return reference.value?.value || '';
    }
    return reference?.value || '';
};

const ReferenceEditor = ({
    label,
    path,
    reference,
    modes,
    variables,
    literalType = 'String',
    allowedReferenceTypes,
    onChange,
}) => {
    const mode = getReferenceMode(reference);
    const selectableModes = modes.filter(
        (availableMode) => availableMode !== 'expression'
    );
    const availableModes = selectableModes.includes(mode)
        ? selectableModes
        : [mode, ...selectableModes];
    return (
        <FieldAnchor path={path} width="100%">
            <Flex align="center" gap={2} mb={1}>
                <Text as="label" flex="1" fontSize="sm">
                    {label}
                </Text>
                <NativeSelect.Root width="8rem" size="sm">
                    <NativeSelect.Field
                        aria-label={`${label} source`}
                        value={mode}
                        onChange={(event) =>
                            onChange(
                                replaceReferenceMode(
                                    reference,
                                    event.target.value,
                                    literalType
                                )
                            )
                        }
                    >
                        {availableModes.map((availableMode) => (
                            <option
                                key={availableMode}
                                value={availableMode}
                            >
                                    {
                                        {
                                        literal: 'Text',
                                        variable: 'Variable',
                                        expression: 'Expression',
                                        tenant: 'Tenant item',
                                        }[availableMode]
                                    }
                            </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
                {modes.includes('expression') && (
                    <ExpressionBuilder
                        valuePath="value"
                        label={label}
                        value={reference}
                        onSave={(expression) =>
                            onChange({
                                ...(reference || {}),
                                type: 'Expression',
                                value: expression,
                            })
                        }
                        onClear={() =>
                            onChange({ type: 'String', value: '' })
                        }
                    />
                )}
            </Flex>
            {mode === 'tenant' ? (
                <Input
                    aria-label={label}
                    value={readReferenceValue(reference)}
                    readOnly
                />
            ) : mode === 'variable' ? (
                <NativeSelect.Root width="100%">
                    <NativeSelect.Field
                        aria-label={`${label} variable`}
                        value={readReferenceValue(reference)}
                        onChange={(event) => {
                            const variable = variables.find(
                                (candidate) =>
                                    candidate.value.name ===
                                    event.target.value
                            );
                            if (!variable) return;
                            onChange({
                                ...reference,
                                value: {
                                    ...reference.value,
                                    type: variable.type,
                                    value: variable.value.name,
                                },
                            });
                        }}
                    >
                        <option value="" />
                        {variables.map((variable) => (
                            <option
                                key={variable.value.name}
                                value={variable.value.name}
                            >
                                {variable.value.name}
                            </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
            ) : mode === 'expression' ? (
                <Box
                    borderWidth="1px"
                    p={2}
                    whiteSpace="pre-wrap"
                    fontFamily="mono"
                    fontSize="sm"
                >
                    {reference.value?.code || 'Empty expression'}
                </Box>
            ) : (
                <Input
                    aria-label={label}
                    value={readReferenceValue(reference)}
                    onChange={(event) =>
                        onChange(
                            setReferenceLiteral(
                                reference,
                                event.target.value,
                                literalType
                            )
                        )
                    }
                />
            )}
            {modes.includes('tenant') && (
                <Box mt={2}>
                    <TenantCatalogSearch
                        kind="participant"
                        allowedReferenceTypes={
                            allowedReferenceTypes
                        }
                        onSelect={onChange}
                    />
                </Box>
            )}
        </FieldAnchor>
    );
};

const updateRecipientProperty = (
    recipient,
    property,
    value
) => ({
    ...recipient,
    value: {
        ...recipient.value,
        [property]: value,
    },
});

export default function ESignatureRecipientsControl({
    value,
    onChange,
}) {
    const field = useFieldPath();
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(() =>
        Array.isArray(value) ? structuredClone(value) : []
    );
    const [validationErrors, setValidationErrors] = useState([]);
    const { definedVariables } = useWorkflowMetadata();
    const variables = (definedVariables || []).filter((variable) =>
        ['Actor', 'Text'].includes(variable.value?.displayType)
    );
    const recipients = Array.isArray(draft) ? draft : [];
    const commitRecipients = setDraft;
    const openEditor = () => {
        setDraft(Array.isArray(value) ? structuredClone(value) : []);
        setValidationErrors([]);
        setOpen(true);
    };
    const knownRecipientTypes = [
        ...new Set([
            'Signer',
            'InPersonSigner',
            ...recipients
                .map(
                    (recipient) =>
                        recipient.value?.recipientType?.value
                )
                .filter((type) => typeof type === 'string' && type),
        ]),
    ];
    const knownAuthenticationTypes = [
        ...new Set([
            'None',
            'SMS',
            'AccessCode',
            'Phone',
            ...recipients
                .map(
                    (recipient) =>
                        recipient.value
                            ?.recipientAuthenticationType?.value ||
                        recipient.value?.authenticationType
                )
                .filter((type) => typeof type === 'string' && type),
        ]),
    ];

    const editor = (
        <Flex direction="column" gap={3} width="100%">
            {recipients.map((recipient, index) => {
                const details = recipient.value || {};
                const authenticationReference =
                    details.recipientAuthenticationType;
                const authenticationIsExpression =
                    authenticationReference?.type === 'Expression';
                const authenticationType =
                    (authenticationIsExpression
                        ? 'Expression'
                        : authenticationReference?.value) ||
                    details.authenticationType ||
                    'None';
                const recipientTypeReference = details.recipientType;
                const recipientTypeIsExpression =
                    recipientTypeReference?.type === 'Expression';
                const recipientType =
                    (recipientTypeIsExpression
                        ? 'Expression'
                        : recipientTypeReference?.value) || 'Signer';
                const update = (nextRecipient) =>
                    commitRecipients(
                        recipients.map((current, itemIndex) =>
                            itemIndex === index
                                ? nextRecipient
                                : current
                        )
                    );
                return (
                    <FieldAnchor
                        path={`${index}.value`}
                        key={index}
                        borderWidth="1px"
                        borderColor="gray.200"
                        p={3}
                    >
                        <Flex
                            align="center"
                            justify="space-between"
                            mb={3}
                        >
                            <Text fontWeight="semibold">
                                Recipient {index + 1}
                            </Text>
                            <Button
                                aria-label="Remove recipient"
                                size="xs"
                                variant="ghost"
                                onClick={() =>
                                    commitRecipients(
                                        recipients.filter(
                                            (_, itemIndex) =>
                                                itemIndex !== index
                                        )
                                    )
                                }
                            >
                                <FiTrash2 />
                            </Button>
                        </Flex>
                        <Flex direction="column" gap={3}>
                            <ReferenceEditor
                                path="recipient"
                                label="Recipient"
                                reference={details.recipient}
                                modes={[
                                    'literal',
                                    'variable',
                                    'expression',
                                    'tenant',
                                ]}
                                literalType="Email"
                                allowedReferenceTypes={[
                                    'User',
                                    'Contact',
                                    'Group',
                                ]}
                                variables={variables}
                                onChange={(nextValue) =>
                                    update(
                                        updateRecipientProperty(
                                            recipient,
                                            'recipient',
                                            nextValue
                                        )
                                    )
                                }
                            />
                            {!['User', 'Contact', 'Group'].includes(
                                details.recipient?.type
                            ) && (
                                <>
                                    <ReferenceEditor
                                        path="firstName"
                                        label="First name"
                                        reference={details.firstName}
                                        modes={[
                                            'literal',
                                            'expression',
                                        ]}
                                        variables={variables}
                                        onChange={(nextValue) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'firstName',
                                                    nextValue
                                                )
                                            )
                                        }
                                    />
                                    <ReferenceEditor
                                        path="lastName"
                                        label="Last name"
                                        reference={details.lastName}
                                        modes={[
                                            'literal',
                                            'expression',
                                        ]}
                                        variables={variables}
                                        onChange={(nextValue) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'lastName',
                                                    nextValue
                                                )
                                            )
                                        }
                                    />
                                </>
                            )}
                            <Box width="100%">
                                <Flex align="center" mb={1}>
                                    <Text as="label" flex="1" fontSize="sm">
                                        Recipient type
                                    </Text>
                                    <ExpressionBuilder
                                        valuePath="recipientType.value"
                                        label="Recipient type"
                                        value={recipientTypeReference}
                                        onSave={(expression) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'recipientType',
                                                    {
                                                        ...(recipientTypeReference || {}),
                                                        type: 'Expression',
                                                        value: expression,
                                                    }
                                                )
                                            )
                                        }
                                        onClear={() =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'recipientType',
                                                    {
                                                        type: 'String',
                                                        value: 'Signer',
                                                    }
                                                )
                                            )
                                        }
                                    />
                                </Flex>
                                <NativeSelect.Root width="100%">
                                    <NativeSelect.Field
                                        value={
                                            recipientType
                                        }
                                        onChange={(event) =>
                                            event.target.value !==
                                                'Expression' &&
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'recipientType',
                                                    {
                                                        ...(details.recipientType || {
                                                            type: 'String',
                                                        }),
                                                        value: event
                                                            .target
                                                            .value,
                                                    }
                                                )
                                            )
                                        }
                                    >
                                        {knownRecipientTypes.map((type) => (
                                            <option
                                                key={type}
                                                value={type}
                                            >
                                                {type}
                                            </option>
                                        ))}
                                        {recipientTypeIsExpression && (
                                            <option value="Expression">
                                                Expression
                                            </option>
                                        )}
                                    </NativeSelect.Field>
                                    <NativeSelect.Indicator />
                                </NativeSelect.Root>
                            </Box>
                            <ReferenceEditor
                                path="templateRole"
                                label="Template role"
                                reference={details.templateRole}
                                modes={['literal', 'expression']}
                                variables={variables}
                                onChange={(nextValue) =>
                                    update(
                                        updateRecipientProperty(
                                            recipient,
                                            'templateRole',
                                            nextValue
                                        )
                                    )
                                }
                            />
                            <Input
                                aria-label="Signing order"
                                type="number"
                                min={1}
                                value={
                                    details.signingOrder?.value ??
                                    index + 1
                                }
                                onChange={(event) =>
                                    update(
                                        updateRecipientProperty(
                                            recipient,
                                            'signingOrder',
                                            {
                                                ...(details.signingOrder || {
                                                    type: 'Number',
                                                }),
                                                value: Number(
                                                    event.target.value
                                                ),
                                            }
                                        )
                                    )
                                }
                            />
                            <Box width="100%">
                                <Flex align="center" mb={1}>
                                    <Text as="label" flex="1" fontSize="sm">
                                    Authentication
                                    </Text>
                                    <ExpressionBuilder
                                        valuePath="recipientAuthenticationType.value"
                                        label="Authentication"
                                        value={authenticationReference}
                                        onSave={(expression) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'recipientAuthenticationType',
                                                    {
                                                        ...(authenticationReference || {}),
                                                        type: 'Expression',
                                                        value: expression,
                                                    }
                                                )
                                            )
                                        }
                                        onClear={() =>
                                            update(
                                                updateRecipientAuthentication(
                                                    recipient,
                                                    'None'
                                                )
                                            )
                                        }
                                    />
                                </Flex>
                                <NativeSelect.Root width="100%">
                                    <NativeSelect.Field
                                        value={authenticationType}
                                        onChange={(event) =>
                                            event.target.value !==
                                                'Expression' &&
                                            update(
                                                updateRecipientAuthentication(
                                                    recipient,
                                                    event.target.value
                                                )
                                            )
                                        }
                                    >
                                        {knownAuthenticationTypes.map(
                                            (type) => (
                                                <option
                                                    key={type}
                                                    value={type}
                                                >
                                                    {type}
                                                </option>
                                            )
                                        )}
                                        {authenticationIsExpression && (
                                            <option value="Expression">
                                                Expression
                                            </option>
                                        )}
                                    </NativeSelect.Field>
                                    <NativeSelect.Indicator />
                                </NativeSelect.Root>
                            </Box>
                            {(authenticationIsExpression ||
                                authenticationType === 'AccessCode') && (
                                <Input
                                    aria-label="Access code"
                                    value={
                                        details
                                            .recipientAuthenticationAccessCode
                                            ?.value || ''
                                    }
                                    onChange={(event) =>
                                        update(
                                            updateRecipientProperty(
                                                recipient,
                                                'recipientAuthenticationAccessCode',
                                                {
                                                    ...(details.recipientAuthenticationAccessCode || {
                                                        type: 'String',
                                                    }),
                                                    value: event.target
                                                        .value,
                                                }
                                            )
                                        )
                                    }
                                />
                            )}
                            {(authenticationIsExpression ||
                                ['SMS', 'Phone'].includes(
                                    authenticationType
                                )) && (
                                <>
                                    <Input
                                        aria-label="Phone number"
                                        value={
                                            details
                                                .recipientAuthenticationPhoneNumber
                                                ?.value || ''
                                        }
                                        onChange={(event) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'recipientAuthenticationPhoneNumber',
                                                    {
                                                        ...(details.recipientAuthenticationPhoneNumber || {
                                                            type: 'String',
                                                        }),
                                                        value: event
                                                            .target
                                                            .value,
                                                    }
                                                )
                                            )
                                        }
                                    />
                                    <Checkbox.Root
                                        checked={
                                            details
                                                .allowRecipientToProvidePhoneNumber
                                                ?.value === true
                                        }
                                        onCheckedChange={({
                                            checked,
                                        }) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'allowRecipientToProvidePhoneNumber',
                                                    {
                                                        ...(details.allowRecipientToProvidePhoneNumber || {
                                                            type: 'Bool',
                                                        }),
                                                        value:
                                                            checked ===
                                                            true,
                                                    }
                                                )
                                            )
                                        }
                                    >
                                        <Checkbox.HiddenInput />
                                        <Checkbox.Control />
                                        <Checkbox.Label>
                                            Let recipient provide phone
                                            number
                                        </Checkbox.Label>
                                    </Checkbox.Root>
                                </>
                            )}
                            {(recipientType === 'InPersonSigner' ||
                                recipientTypeIsExpression ||
                                details.host?.type === 'Expression') && (
                                <>
                                    <ReferenceEditor
                                        path="host"
                                        label="Host"
                                        reference={details.host}
                                        modes={[
                                            'literal',
                                            'variable',
                                            'expression',
                                            'tenant',
                                        ]}
                                        literalType="Email"
                                        allowedReferenceTypes={[
                                            'User',
                                            'Contact',
                                        ]}
                                        variables={variables}
                                        onChange={(nextValue) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'host',
                                                    nextValue
                                                )
                                            )
                                        }
                                    />
                                    <ReferenceEditor
                                        path="hostFirstName"
                                        label="Host first name"
                                        reference={
                                            details.hostFirstName
                                        }
                                        modes={[
                                            'literal',
                                            'expression',
                                        ]}
                                        variables={variables}
                                        onChange={(nextValue) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'hostFirstName',
                                                    nextValue
                                                )
                                            )
                                        }
                                    />
                                    <ReferenceEditor
                                        path="hostLastName"
                                        label="Host last name"
                                        reference={details.hostLastName}
                                        modes={[
                                            'literal',
                                            'expression',
                                        ]}
                                        variables={variables}
                                        onChange={(nextValue) =>
                                            update(
                                                updateRecipientProperty(
                                                    recipient,
                                                    'hostLastName',
                                                    nextValue
                                                )
                                            )
                                        }
                                    />
                                </>
                            )}
                        </Flex>
                    </FieldAnchor>
                );
            })}
            <Button
                size="sm"
                variant="outline"
                onClick={() =>
                    commitRecipients([
                        ...recipients,
                        createESignatureRecipient(
                            recipients.length + 1
                        ),
                    ])
                }
            >
                <FiPlus />
                Add Recipient
            </Button>
            {validationErrors.length > 0 && (
                <Box
                    borderWidth="1px"
                    borderColor="red.300"
                    p={3}
                >
                    {validationErrors.flatMap((errors, index) =>
                        errors.map((error) => (
                            <Text
                                key={`${index}-${error}`}
                                color="red.600"
                                fontSize="sm"
                            >
                                Recipient {index + 1}: {error}
                            </Text>
                        ))
                    )}
                </Box>
            )}
        </Flex>
    );

    return (
        <>
            <Button data-field-owner={field.owner} data-field-editor={field.path} width="100%" variant="outline" onClick={openEditor}>
                {Array.isArray(value) && value.length > 0
                    ? `Edit Recipients (${value.length})`
                    : 'Add Recipients'}
            </Button>
            <Dialog.Root
                open={open}
                onOpenChange={({ open: nextOpen }) =>
                    setOpen(nextOpen)
                }
                size="xl"
                placement="center"
                scrollBehavior="inside"
            >
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content data-field-owner={field.owner} data-field-path={field.path} data-field-dialog={field.path} tabIndex={-1}>
                            <Dialog.Header>
                                <Dialog.Title>Add Recipients</Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>{editor}</Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    onClick={() => {
                                        const errors =
                                            validateESignatureRecipients(
                                                draft
                                            );
                                        if (
                                            errors.some(
                                                (recipientErrors) =>
                                                    recipientErrors.length >
                                                    0
                                            )
                                        ) {
                                            setValidationErrors(errors);
                                            return;
                                        }
                                        onChange(
                                            normalizeESignatureRecipients(
                                                draft
                                            )
                                        );
                                        setOpen(false);
                                    }}
                                >
                                    Save
                                </Button>
                                <Button
                                    variant="outline"
                                    onClick={() => setOpen(false)}
                                >
                                    Cancel
                                </Button>
                            </Dialog.Footer>
                        </Dialog.Content>
                    </Dialog.Positioner>
                </Portal>
            </Dialog.Root>
        </>
    );
}
