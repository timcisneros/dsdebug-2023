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
import {
    FiChevronDown,
    FiChevronUp,
    FiPlus,
    FiTrash2,
} from 'react-icons/fi';
import { useWorkflowMetadata } from '../../contexts/NodeContext';
import ExpressionBuilder from './ExpressionBuilder';
import { FieldAnchor, useFieldPath } from './FieldNavigation';
import TenantCatalogSearch from './TenantCatalogSearch';
import {
    createVariableSelection,
    readTypedValue,
    replaceTypedValue,
} from '../../utils/structuredFieldValue';
import {
    createSchemaVariableReference,
    flattenVariableSelections,
} from '../../utils/variableSchema';
import {
    appendConditionItem,
    getAllowedConditionOperatorValues,
    removeConditionItem,
    validateConditionGroup,
    validateDecisions,
} from '../../utils/conditionValue';

const createGuid = () =>
    globalThis.crypto?.randomUUID?.() ||
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
        const random = Math.floor(Math.random() * 16);
        const value = character === 'x' ? random : (random & 0x3) | 0x8;
        return value.toString(16);
    });

const replaceAt = (items, index, replacement) =>
    items.map((item, itemIndex) =>
        itemIndex === index ? replacement : item
    );

const Section = ({ title, children, onRemove, path = '' }) => (
    <FieldAnchor path={path} width="100%" borderWidth="1px" borderColor="gray.200" p={3}>
        <Flex align="center" justify="space-between" mb={3}>
            <Text fontSize="sm" fontWeight="semibold">
                {title}
            </Text>
            {onRemove && (
                <Button
                    aria-label={`Remove ${title}`}
                    size="xs"
                    variant="ghost"
                    onClick={onRemove}
                >
                    <FiTrash2 />
                </Button>
            )}
        </Flex>
        <Flex direction="column" gap={3}>
            {children}
        </Flex>
    </FieldAnchor>
);

const LabeledInput = ({ label, value, onChange, type = 'text', path = '' }) => (
    <FieldAnchor path={path} width="100%">
        <Text as="label" display="block" fontSize="sm" mb={1}>
            {label}
        </Text>
        <Input
            aria-label={label}
            type={type}
            value={value ?? ''}
            onChange={(event) => onChange(event.target.value)}
        />
    </FieldAnchor>
);

const AddButton = ({ children, onClick }) => (
    <Button width="100%" size="sm" variant="outline" onClick={onClick}>
        <FiPlus />
        {children}
    </Button>
);

const TypedValueInput = ({
    label,
    path = '',
    value,
    onChange,
    allowExpression = false,
}) => {
    const isExpression = value?.type === 'Expression';
    return (
        <FieldAnchor path={path} width="100%">
            <Flex align="center" mb={1}>
                <Text as="label" flex="1" fontSize="sm">
                    {label}
                </Text>
                {(allowExpression || isExpression) && (
                    <ExpressionBuilder
                        valuePath="value"
                        label={label}
                        value={value}
                        onSave={(expression) =>
                            onChange(
                                {
                                    ...(value || {}),
                                    type: 'Expression',
                                    value: expression,
                                }
                            )
                        }
                        onClear={() =>
                            onChange({ type: 'String', value: '' })
                        }
                    />
                )}
            </Flex>
            {isExpression ? (
                <Box
                    borderWidth="1px"
                    p={2}
                    whiteSpace="pre-wrap"
                    fontFamily="mono"
                    fontSize="sm"
                >
                    {value.value?.code || 'Empty expression'}
                </Box>
            ) : (
                <Input
                    aria-label={label}
                    value={readTypedValue(value)}
                    onChange={(event) =>
                        onChange(
                            replaceTypedValue(
                                value,
                                event.target.value
                            )
                        )
                    }
                />
            )}
        </FieldAnchor>
    );
};

const LiteralOrVariableInput = ({ label, value, onChange, path = '' }) => {
    const { definedVariables } = useWorkflowMetadata();
    const isVariable = value?.type === 'Variable';
    return (
        <FieldAnchor path={path} as={Flex} direction="column" gap={2}>
            <NativeSelect.Root width="100%">
                <NativeSelect.Field
                    aria-label={`${label} source`}
                    value={isVariable ? 'variable' : 'literal'}
                    onChange={(event) =>
                        onChange(
                            event.target.value === 'variable'
                                ? {
                                      type: 'Variable',
                                      value: {
                                          type: 'String',
                                          value: '',
                                      },
                                  }
                                : { type: 'String', value: '' }
                        )
                    }
                >
                    <option value="literal">Value</option>
                    <option value="variable">Variable</option>
                </NativeSelect.Field>
                <NativeSelect.Indicator />
            </NativeSelect.Root>
            {isVariable ? (
                <NativeSelect.Root width="100%">
                    <NativeSelect.Field
                        aria-label={`${label} variable`}
                        value={value.value?.value || ''}
                        onChange={(event) => {
                            const variable = (
                                definedVariables || []
                            ).find(
                                (candidate) =>
                                    candidate.value?.name ===
                                    event.target.value
                            );
                            if (variable) {
                                onChange(
                                    createVariableSelection(
                                        value,
                                        variable
                                    )
                                );
                            }
                        }}
                    >
                        <option value="" />
                        {(definedVariables || []).map(
                            (variable) => (
                                <option
                                    key={variable.value.name}
                                    value={variable.value.name}
                                >
                                    {variable.value.name}
                                </option>
                            )
                        )}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
            ) : (
                <TypedValueInput
                    label={label}
                    value={value}
                    onChange={onChange}
                />
            )}
        </FieldAnchor>
    );
};

const createInputUpdate = () => ({
    inputName: '',
    inputValue: '',
});

const createVariableUpdate = () => ({
    variableToConfigure: {
        type: 'Variable',
        value: { type: 'String', value: '' },
    },
    variableValue: { type: 'String', value: '' },
});

const createParentVariableUpdate = () => ({
    variableToConfigure: {
        type: 'Definition',
        value: {
            name: '',
            version: '',
            variable: { type: 'String', value: '' },
        },
    },
    variableValue: { type: 'String', value: '' },
});

const createMetadataUpdate = () => ({
    metadataToConfigure: {
        type: 'MetadataField',
        value: [
            {
                type: 'Object',
                value: { name: '', groupName: '', setName: null },
            },
        ],
    },
    variableValue: { type: 'String', value: '' },
});

const createOutput = () => ({
    type: 'Output',
    value: { name: 'New Output', referenceKey: createGuid() },
});

const createCondition = () => ({ guid: createGuid() });

const createConditionGroup = () => ({
    conditions: [createCondition()],
    logicalOperator: '',
    guid: createGuid(),
});

const createDecision = () => ({
    condition: createConditionGroup(),
    output: {
        type: 'Output',
        value: { name: '', referenceKey: createGuid() },
    },
});

const createTimer = (options = {}, index = 0) => ({
    initial: {
        type: 'Period',
        value: {
            months: 0,
            weeks: 0,
            days: 0,
            hours: 0,
            minutes: 0,
            seconds: 0,
        },
    },
    calendar: { type: 'String', value: '' },
    recurring: '',
    output: {
        type: 'Output',
        value: {
            name: (options.outputDefault || 'Timeout - Action').replace(
                '{0}',
                String(index + 1)
            ),
            referenceKey: createGuid(),
        },
    },
});

const emptyPeriod = () => ({
    type: 'Period',
    value: {
        months: 0,
        weeks: 0,
        days: 0,
        hours: 0,
        minutes: 0,
        seconds: 0,
    },
});

const conditionOperators = [
    { value: 'equals', label: '=' },
    { value: 'notequals', label: '<>' },
    { value: 'containsdata', label: 'Contains data', unary: true },
    {
        value: 'doesnotcontaindata',
        label: 'Does not contain data',
        unary: true,
    },
    { value: 'gt', label: '>' },
    { value: 'gtoet', label: '>=' },
    { value: 'lt', label: '<' },
    { value: 'ltoet', label: '<=' },
    { value: 'in', label: 'In' },
    { value: 'notin', label: 'Not in' },
    { value: 'contains', label: 'Contains' },
    { value: 'notcontains', label: 'Does not contain' },
    { value: 'beginswith', label: 'Begins with' },
    { value: 'doesnotbeginwith', label: 'Does not begin with' },
    { value: 'endswith', label: 'Ends with' },
    { value: 'doesnotendwith', label: 'Does not end with' },
    { value: 'lastxdays', label: 'Last X days' },
];

const ConditionOperand = ({
    label,
    path = '',
    value,
    onChange,
    allowLiteral = true,
    allowExpression = false,
}) => {
    const { definedVariables } = useWorkflowMetadata();
    const variableSelections = flattenVariableSelections(
        definedVariables
    );
    const mode =
        value?.type === 'Variable'
            ? 'variable'
            : value?.type === 'Expression'
              ? 'expression'
              : 'literal';
    return (
        <FieldAnchor path={path} as={Flex} direction="column" gap={2}>
            <NativeSelect.Root width="100%">
                <NativeSelect.Field
                    aria-label={`${label} source`}
                    value={mode}
                    onChange={(event) => {
                        if (event.target.value === 'variable') {
                            onChange({
                                type: 'Variable',
                                value: { type: 'String', value: '' },
                            });
                        } else if (event.target.value === 'literal') {
                            onChange({ type: 'String', value: '' });
                        } else if (
                            event.target.value === 'expression'
                        ) {
                            onChange({
                                type: 'Expression',
                                value: {
                                    code: '',
                                    additionalCode: '',
                                },
                            });
                        }
                    }}
                >
                    <option value="variable">Variable</option>
                    {(allowLiteral || mode === 'literal') && (
                        <option value="literal">Value</option>
                    )}
                    {(allowExpression || mode === 'expression') && (
                        <option value="expression">Expression</option>
                    )}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
            </NativeSelect.Root>
            {mode === 'variable' ? (
                <FieldAnchor path="value.value" as={NativeSelect.Root} width="100%">
                    <NativeSelect.Field
                        aria-label={`${label} variable`}
                        value={value.value?.value || ''}
                        onChange={(event) => {
                            const selection =
                                variableSelections.find(
                                    (candidate) =>
                                        candidate.value ===
                                        event.target.value
                                );
                            if (selection) {
                                onChange(
                                    createSchemaVariableReference(
                                        selection
                                    )
                                );
                            }
                        }}
                    >
                        <option value="" />
                        {typeof value.value?.value === 'string' && value.value.value &&
                            !variableSelections.some(selection => selection.value === value.value.value) && (
                                <option value={value.value.value}>{value.value.value}</option>
                            )}
                        {variableSelections.map((selection) => (
                            <option
                                key={selection.value}
                                value={selection.value}
                            >
                                {selection.label}
                            </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </FieldAnchor>
            ) : mode === 'expression' ? (
                <Flex direction="column" gap={2}>
                    <Box
                        borderWidth="1px"
                        p={2}
                        whiteSpace="pre-wrap"
                        fontFamily="mono"
                        fontSize="sm"
                    >
                        {value.value?.code || 'Empty expression'}
                    </Box>
                    <ExpressionBuilder
                        valuePath="value"
                        label={label}
                        value={value}
                        onSave={(expression) =>
                            onChange({
                                ...(value || {}),
                                type: 'Expression',
                                value: expression,
                            })
                        }
                        onClear={() =>
                            onChange({
                                type: 'Variable',
                                value: {
                                    type: 'String',
                                    value: '',
                                },
                            })
                        }
                    />
                </Flex>
            ) : (
                <TypedValueInput
                    label={label}
                    value={value}
                    allowExpression={allowExpression}
                    onChange={onChange}
                />
            )}
        </FieldAnchor>
    );
};

const PairList = ({ value, onChange, variableUpdates = false }) => {
    const { definedVariables } = useWorkflowMetadata();
    const variables = definedVariables || [];
    const items = Array.isArray(value) ? value : [];
    const createItem = variableUpdates
        ? createVariableUpdate
        : createInputUpdate;
    return (
        <Flex direction="column" gap={3} width="100%">
            {items.map((item, index) => {
                const nameKey = variableUpdates
                    ? 'variableToConfigure'
                    : 'inputName';
                const valueKey = variableUpdates
                    ? 'variableValue'
                    : 'inputValue';
                const targetValue = readTypedValue(item[nameKey]);
                return (
                    <Section
                        key={item.guid || index}
                        path={String(index)}
                        title={`${variableUpdates ? 'Variable' : 'Value'} ${index + 1}`}
                        onRemove={() =>
                            onChange(items.filter((_, itemIndex) => itemIndex !== index))
                        }
                    >
                        {variableUpdates ? (
                            <FieldAnchor path={nameKey} width="100%">
                                <Text
                                    as="label"
                                    display="block"
                                    fontSize="sm"
                                    mb={1}
                                >
                                    Variable
                                </Text>
                                <NativeSelect.Root width="100%">
                                    <NativeSelect.Field
                                        aria-label="Variable"
                                        value={targetValue}
                                        onChange={(event) => {
                                            const variable =
                                                variables.find(
                                                    (candidate) =>
                                                        candidate.value
                                                            .name ===
                                                        event.target
                                                            .value
                                                );
                                            if (!variable) return;
                                            onChange(
                                                replaceAt(
                                                    items,
                                                    index,
                                                    {
                                                        ...item,
                                                        [nameKey]:
                                                            createVariableSelection(
                                                                item[
                                                                    nameKey
                                                                ],
                                                                variable
                                                            ),
                                                    }
                                                )
                                            );
                                        }}
                                    >
                                        <option value="" />
                                        {typeof targetValue === 'string' && targetValue &&
                                            !variables.some(variable => variable.value.name === targetValue) && (
                                            <option value={targetValue}>{targetValue}</option>
                                        )}
                                        {variables.map(
                                            (variable) => (
                                                <option
                                                    key={
                                                        variable.value
                                                            .name
                                                    }
                                                    value={
                                                        variable.value
                                                            .name
                                                    }
                                                >
                                                    {
                                                        variable.value
                                                            .name
                                                    }
                                                </option>
                                            )
                                        )}
                                    </NativeSelect.Field>
                                    <NativeSelect.Indicator />
                                </NativeSelect.Root>
                            </FieldAnchor>
                        ) : (
                            <LabeledInput
                                path={nameKey}
                                label="Target Identifier"
                                value={readTypedValue(
                                    item[nameKey]
                                )}
                                onChange={(nextValue) =>
                                    onChange(
                                        replaceAt(items, index, {
                                            ...item,
                                            [nameKey]:
                                                replaceTypedValue(
                                                    item[nameKey],
                                                    nextValue
                                                ),
                                        })
                                    )
                                }
                            />
                        )}
                        <TypedValueInput
                            path={valueKey}
                            label="Value"
                            value={item[valueKey]}
                            allowExpression={variableUpdates}
                            onChange={(nextValue) =>
                                onChange(
                                    replaceAt(items, index, {
                                        ...item,
                                        [valueKey]: nextValue,
                                    })
                                )
                            }
                        />
                    </Section>
                );
            })}
            <AddButton onClick={() => onChange([...items, createItem()])}>
                Add {variableUpdates ? 'Variable' : 'Value'}
            </AddButton>
        </Flex>
    );
};

const MetadataList = ({ value, onChange }) => {
    const items = Array.isArray(value) ? value : [];
    return (
        <Flex direction="column" gap={3} width="100%">
            {items.map((item, index) => {
                const metadata =
                    item.metadataToConfigure?.value?.[0]?.value || {};
                return (
                    <Section
                        key={index}
                        path={String(index)}
                        title={`Metadata ${index + 1}`}
                        onRemove={() =>
                            onChange(items.filter((_, itemIndex) => itemIndex !== index))
                        }
                    >
                        <Text fontSize="sm">
                            {metadata.groupName}
                            {metadata.setName
                                ? ` / ${metadata.setName}`
                                : ''}
                            {metadata.name
                                ? ` / ${metadata.name}`
                                : 'No attribute selected'}
                        </Text>
                        <TenantCatalogSearch
                            kind="metadataField"
                            onSelect={(metadataToConfigure) =>
                                onChange(
                                    replaceAt(items, index, {
                                        ...item,
                                        metadataToConfigure,
                                    })
                                )
                            }
                        />
                        <LiteralOrVariableInput
                            path="variableValue"
                            label="New Variable Value"
                            value={item.variableValue}
                            onChange={(variableValue) =>
                                onChange(
                                    replaceAt(items, index, {
                                        ...item,
                                        variableValue,
                                    })
                                )
                            }
                        />
                    </Section>
                );
            })}
            <AddButton onClick={() => onChange([...items, createMetadataUpdate()])}>
                Add Metadata Field
            </AddButton>
        </Flex>
    );
};

const ParentVariableList = ({ value, onChange }) => {
    const items = Array.isArray(value) ? value : [];
    return (
        <Flex direction="column" gap={3} width="100%">
            {items.map((item, index) => (
                <Section
                    key={index}
                    path={String(index)}
                    title={`Variable ${index + 1}`}
                    onRemove={() =>
                        onChange(
                            items.filter(
                                (_, itemIndex) =>
                                    itemIndex !== index
                            )
                        )
                    }
                >
                    <Text fontSize="sm">
                        {item.variableToConfigure?.value?.name
                            ? `${item.variableToConfigure.value.name} — V${item.variableToConfigure.value.version} — ${item.variableToConfigure.value.variable?.value}`
                            : 'No parent workflow variable selected'}
                    </Text>
                    <TenantCatalogSearch
                        kind="workflowVariable"
                        onSelect={(variableToConfigure) =>
                            onChange(
                                replaceAt(items, index, {
                                    ...item,
                                    variableToConfigure,
                                })
                            )
                        }
                    />
                    <ConditionOperand
                        path="variableValue"
                        label="New Variable Value"
                        value={item.variableValue}
                        onChange={(variableValue) =>
                            onChange(
                                replaceAt(items, index, {
                                    ...item,
                                    variableValue,
                                })
                            )
                        }
                    />
                </Section>
            ))}
            <AddButton
                onClick={() =>
                    onChange([
                        ...items,
                        createParentVariableUpdate(),
                    ])
                }
            >
                Add Variable
            </AddButton>
        </Flex>
    );
};

const isStepCancelledOutput = (item) =>
    item?.value?.name?.trim().toLowerCase() === 'step cancelled';

const isSystemOutput = (item, options) =>
    options.enableStepCancellation &&
    options.systemOutputKeys?.has(item?.value?.referenceKey);

const getOutputError = (items, options) => {
    const editableItems = options.enableStepCancellation
        ? items.filter((item) => !isSystemOutput(item, options))
        : items;
    const names = editableItems
        .map((item) => item?.value?.name)
        .filter(Boolean);
    if (
        options.enableStepCancellation &&
        editableItems.some(isStepCancelledOutput)
    ) {
        return '"Step Cancelled" is reserved by the workflow system.';
    }
    if (new Set(names).size !== names.length) {
        return 'All output names must be unique.';
    }
    return '';
};

const OutputList = ({ value, onChange, options = {} }) => {
    const items = Array.isArray(value) ? value : [];
    const editableItems = options.enableStepCancellation
        ? items.filter((item) => !isSystemOutput(item, options))
        : items;
    return (
        <Flex direction="column" gap={3} width="100%">
            {editableItems.map((item, index) => {
                const sourceIndex = items.indexOf(item);
                return (
                <Section
                    key={item.value?.referenceKey || index}
                    path={String(sourceIndex)}
                    title={`Output ${index + 1}`}
                    onRemove={() =>
                        onChange(
                            items.filter(
                                (_, itemIndex) =>
                                    itemIndex !== sourceIndex
                            )
                        )
                    }
                >
                    <LabeledInput
                        label="Name"
                        value={item.value?.name}
                        onChange={(name) =>
                            onChange(
                                replaceAt(items, sourceIndex, {
                                    ...item,
                                    value: { ...item.value, name },
                                })
                            )
                        }
                    />
                </Section>
                );
            })}
            <AddButton onClick={() => onChange([...items, createOutput()])}>
                Add Output
            </AddButton>
        </Flex>
    );
};

const StringCollection = ({ value, onChange }) => {
    const items = Array.isArray(value) ? value : [];
    const move = (index, offset) => {
        const target = index + offset;
        if (target < 0 || target >= items.length) return;
        const nextItems = [...items];
        [nextItems[index], nextItems[target]] = [
            nextItems[target],
            nextItems[index],
        ];
        onChange(nextItems);
    };
    return (
        <Flex direction="column" gap={3} width="100%">
            {items.map((item, index) => (
                <Flex key={index} align="center" gap={2}>
                    <Input
                        aria-label={`Option ${index + 1}`}
                        value={item?.value ?? ''}
                        onChange={(event) =>
                            onChange(
                                replaceAt(items, index, {
                                    ...(item || {}),
                                    type: item?.type || 'String',
                                    value: event.target.value,
                                })
                            )
                        }
                    />
                    <Button
                        aria-label={`Move option ${index + 1} up`}
                        size="xs"
                        variant="ghost"
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                    >
                        <FiChevronUp />
                    </Button>
                    <Button
                        aria-label={`Move option ${index + 1} down`}
                        size="xs"
                        variant="ghost"
                        disabled={index === items.length - 1}
                        onClick={() => move(index, 1)}
                    >
                        <FiChevronDown />
                    </Button>
                    <Button
                        aria-label={`Remove option ${index + 1}`}
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                            onChange(
                                items.filter(
                                    (_, itemIndex) =>
                                        itemIndex !== index
                                )
                            )
                        }
                    >
                        <FiTrash2 />
                    </Button>
                </Flex>
            ))}
            <AddButton
                onClick={() =>
                    onChange([
                        ...items,
                        { type: 'String', value: '' },
                    ])
                }
            >
                Add Option
            </AddButton>
        </Flex>
    );
};

const ConditionGroup = ({
    value,
    path = '',
    onChange,
    allowExpression = false,
}) => {
    const group = value || createConditionGroup();
    const conditions = Array.isArray(group.conditions) ? group.conditions : [];
    const updateCondition = (index, property, nextValue) => {
        const condition = conditions[index];
        const updatedCondition = {
            ...condition,
            [property]: nextValue,
        };
        onChange({
            ...group,
            conditions: replaceAt(conditions, index, updatedCondition),
        });
    };
    return (
        <FieldAnchor path={path} as={Flex} direction="column" gap={3} width="100%">
            {conditions.map((condition, index) => (
                <Box key={condition.guid || index}>
                    {Array.isArray(condition.conditions) ? (
                        <Section
                            path={`conditions.${index}`}
                            title={`Condition Group ${index + 1}`}
                            onRemove={() =>
                                onChange({
                                    ...group,
                                    conditions: removeConditionItem(
                                        conditions,
                                        index
                                    ),
                                })
                            }
                        >
                            <ConditionGroup
                                value={condition}
                                allowExpression={allowExpression}
                                onChange={(nextCondition) =>
                                    onChange({
                                        ...group,
                                        conditions: replaceAt(
                                            conditions,
                                            index,
                                            nextCondition
                                        ),
                                    })
                                }
                            />
                        </Section>
                    ) : (
                        <Section
                            path={`conditions.${index}`}
                            title={`Condition ${index + 1}`}
                            onRemove={
                                conditions.length > 1
                                    ? () =>
                                          onChange({
                                              ...group,
                                              conditions:
                                                  removeConditionItem(
                                                      conditions,
                                                      index
                                                  ),
                                          })
                                    : undefined
                            }
                        >
                            <ConditionOperand
                                path="leftOperand"
                                label="Left operand"
                                value={condition.leftOperand}
                                allowLiteral={false}
                                allowExpression={allowExpression}
                                onChange={(nextValue) =>
                                    updateCondition(
                                        index,
                                        'leftOperand',
                                        nextValue
                                    )
                                }
                            />
                            <NativeSelect.Root width="100%">
                                <NativeSelect.Field
                                    aria-label="Comparison operator"
                                    value={
                                        condition.comparisonOperator ||
                                        ''
                                    }
                                    onChange={(event) =>
                                        updateCondition(
                                            index,
                                            'comparisonOperator',
                                            event.target.value
                                        )
                                    }
                                >
                                    <option value="">
                                        Make a selection
                                    </option>
                                    {conditionOperators
                                        .filter(
                                            (operator) =>
                                                getAllowedConditionOperatorValues(
                                                    condition.leftOperand
                                                ).includes(
                                                    operator.value
                                                ) ||
                                                operator.value ===
                                                    condition.comparisonOperator
                                        )
                                        .map((operator) => (
                                            <option
                                                key={
                                                    operator.value
                                                }
                                                value={
                                                    operator.value
                                                }
                                            >
                                                {operator.label}
                                            </option>
                                        ))}
                                </NativeSelect.Field>
                                <NativeSelect.Indicator />
                            </NativeSelect.Root>
                            {(!conditionOperators.find(
                                (operator) =>
                                    operator.value ===
                                        condition.comparisonOperator &&
                                    operator.unary
                            ) || condition.rightOperand !== undefined) && (
                                <ConditionOperand
                                    path="rightOperand"
                                    label="Right operand"
                                    value={
                                        condition.rightOperand
                                    }
                                    allowExpression={
                                        allowExpression
                                    }
                                    onChange={(nextValue) =>
                                        updateCondition(
                                            index,
                                            'rightOperand',
                                            nextValue
                                        )
                                    }
                                />
                            )}
                        </Section>
                    )}
                {index < conditions.length - 1 && (
                    <NativeSelect.Root width="100%" mt={3}>
                        <NativeSelect.Field
                            aria-label={`Logical operator ${index + 1}`}
                            value={
                                condition.logicalOperator || 'and'
                            }
                            onChange={(event) =>
                                updateCondition(
                                    index,
                                    'logicalOperator',
                                    event.target.value
                                )
                            }
                        >
                            <option value="and">and</option>
                            <option value="or">or</option>
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                    </NativeSelect.Root>
                )}
                </Box>
            ))}
            <Flex gap={2}>
                <AddButton
                    onClick={() =>
                        onChange({
                            ...group,
                            conditions: appendConditionItem(
                                conditions,
                                createCondition()
                            ),
                        })
                    }
                >
                    Add Condition
                </AddButton>
                <AddButton
                    onClick={() =>
                        onChange({
                            ...group,
                            conditions: appendConditionItem(
                                conditions,
                                createConditionGroup()
                            ),
                        })
                    }
                >
                    Add Group
                </AddButton>
            </Flex>
        </FieldAnchor>
    );
};

const DecisionList = ({
    value,
    onChange,
    allowExpression = true,
}) => {
    const decisionValue = value || {};
    const decisions = Array.isArray(decisionValue.decisions)
        ? decisionValue.decisions
        : [];
    return (
        <Flex direction="column" gap={3} width="100%">
            {decisions.map((decision, index) => (
                <Section
                    key={decision.output?.value?.referenceKey || index}
                    path={`decisions.${index}`}
                    title={`Decision ${index + 1}`}
                    onRemove={() =>
                        onChange({
                            ...decisionValue,
                            decisions: decisions.filter(
                                (_, itemIndex) => itemIndex !== index
                            ),
                        })
                    }
                >
                    <LabeledInput
                        label="Output name"
                        value={decision.output?.value?.name}
                        onChange={(name) =>
                            onChange({
                                ...decisionValue,
                                decisions: replaceAt(decisions, index, {
                                    ...decision,
                                    output: {
                                        ...decision.output,
                                        value: {
                                            ...decision.output?.value,
                                            name,
                                        },
                                    },
                                }),
                            })
                        }
                    />
                    <ConditionGroup
                        path="condition"
                        value={decision.condition}
                        allowExpression={allowExpression}
                        onChange={(condition) =>
                            onChange({
                                ...decisionValue,
                                decisions: replaceAt(decisions, index, {
                                    ...decision,
                                    condition,
                                }),
                            })
                        }
                    />
                </Section>
            ))}
            <AddButton
                onClick={() =>
                    onChange({
                        ...decisionValue,
                        decisions: [...decisions, createDecision()],
                    })
                }
            >
                Add Decision
            </AddButton>
            <LabeledInput
                label="Else output"
                value={decisionValue.elseOutput?.value?.name}
                onChange={(name) =>
                    onChange({
                        ...decisionValue,
                        elseOutput: {
                            ...(decisionValue.elseOutput || {
                                type: 'Output',
                                value: {
                                    name: '',
                                    referenceKey: createGuid(),
                                },
                            }),
                            value: {
                                ...(decisionValue.elseOutput?.value ||
                                    {
                                        name: '',
                                        referenceKey: createGuid(),
                                    }),
                                name,
                            },
                        },
                    })
                }
            />
        </Flex>
    );
};

const PeriodInputs = ({ value, onChange }) => {
    const units = ['months', 'weeks', 'days', 'hours', 'minutes', 'seconds'];
    return units.map((unit) => (
        <LabeledInput
            key={unit}
            label={unit[0].toUpperCase() + unit.slice(1)}
            type="number"
            value={value?.value?.[unit] ?? 0}
            onChange={(nextValue) =>
                onChange({
                    ...(value?.type ? value : emptyPeriod()),
                    type: 'Period',
                    value: {
                        ...(value?.value || emptyPeriod().value),
                        [unit]: Number(nextValue),
                    },
                })
            }
        />
    ));
};

const TimerList = ({ value, onChange, options = {} }) => {
    const timers = Array.isArray(value) ? value : [];
    return (
        <Flex direction="column" gap={3} width="100%">
            {timers.map((timer, index) => (
                <Section
                    key={timer.output?.value?.referenceKey || index}
                    path={String(index)}
                    title={`Timer ${index + 1}`}
                    onRemove={() =>
                        onChange(timers.filter((_, itemIndex) => itemIndex !== index))
                    }
                >
                    <Flex align="center">
                        <Text flex="1" fontSize="sm">
                            Timeout
                        </Text>
                        <ExpressionBuilder
                            valuePath="initial.value"
                            label="Timeout"
                            value={timer.initial}
                            onSave={(expression) =>
                                onChange(
                                    replaceAt(timers, index, {
                                        ...timer,
                                        initial: {
                                            ...(timer.initial || {}),
                                            type: 'Expression',
                                            value: expression,
                                        },
                                    })
                                )
                            }
                            onClear={() =>
                                onChange(
                                    replaceAt(timers, index, {
                                        ...timer,
                                    initial: createTimer(options, index)
                                        .initial,
                                    })
                                )
                            }
                        />
                    </Flex>
                    {timer.initial?.type === 'Expression' ? (
                        <Box
                            borderWidth="1px"
                            p={2}
                            whiteSpace="pre-wrap"
                            fontFamily="mono"
                            fontSize="sm"
                        >
                            {timer.initial.value?.code ||
                                'Empty expression'}
                        </Box>
                    ) : (
                        <PeriodInputs
                            value={timer.initial}
                            onChange={(initial) =>
                                onChange(
                                    replaceAt(timers, index, {
                                        ...timer,
                                        initial,
                                    })
                                )
                            }
                        />
                    )}
                    {options.calendar && <Checkbox.Root
                        checked={
                            timer.calendar?.value === 'Business Hour'
                        }
                        onCheckedChange={({ checked }) =>
                            onChange(
                                replaceAt(timers, index, {
                                    ...timer,
                                    calendar: {
                                        type: 'String',
                                        value:
                                            checked === true
                                                ? 'Business Hour'
                                                : '',
                                    },
                                })
                            )
                        }
                    >
                        <Checkbox.HiddenInput />
                        <Checkbox.Control />
                        <Checkbox.Label>
                            Use business days only
                        </Checkbox.Label>
                    </Checkbox.Root>}
                    {options.recurring && <Checkbox.Root
                        checked={
                            timer.recurringChecked === true ||
                            (timer.recurring !== '' &&
                                timer.recurring != null)
                        }
                        onCheckedChange={({ checked }) =>
                            onChange(
                                replaceAt(timers, index, {
                                    ...timer,
                                    recurringChecked:
                                        checked === true,
                                    recurring:
                                        checked === true
                                            ? timer.recurring &&
                                              timer.recurring !== ''
                                                ? timer.recurring
                                                : emptyPeriod()
                                            : '',
                                })
                            )
                        }
                    >
                        <Checkbox.HiddenInput />
                        <Checkbox.Control />
                        <Checkbox.Label>
                            This is a recurring reminder
                        </Checkbox.Label>
                    </Checkbox.Root>}
                    {options.recurring &&
                        (timer.recurringChecked === true ||
                        (timer.recurring !== '' &&
                            timer.recurring != null)) && (
                        <PeriodInputs
                            value={timer.recurring}
                            onChange={(recurring) =>
                                onChange(
                                    replaceAt(timers, index, {
                                        ...timer,
                                        recurring,
                                        recurringChecked: true,
                                    })
                                )
                            }
                        />
                    )}
                    {options.showOutput && <LabeledInput
                        label="Output name"
                        value={timer.output?.value?.name}
                        onChange={(name) =>
                            onChange(
                                replaceAt(timers, index, {
                                    ...timer,
                                    output: {
                                        ...timer.output,
                                        value: { ...timer.output?.value, name },
                                    },
                                })
                            )
                        }
                    />}
                </Section>
            ))}
            {options.allowAdd && (
                <AddButton
                    onClick={() =>
                        onChange([
                            ...timers,
                            createTimer(options, timers.length),
                        ])
                    }
                >
                    Add Timer
                </AddButton>
            )}
        </Flex>
    );
};

const renderStructuredEditor = (kind, value, onChange, options) => {
    if (kind === 'VariableUpdates') {
        return <PairList value={value} onChange={onChange} variableUpdates />;
    }
    if (kind === 'InputUpdates') {
        return <PairList value={value} onChange={onChange} />;
    }
    if (kind === 'ParentVariableUpdates') {
        return (
            <ParentVariableList
                value={value}
                onChange={onChange}
            />
        );
    }
    if (kind === 'MetadataUpdates') {
        return <MetadataList value={value} onChange={onChange} />;
    }
    if (kind === 'Outputs') {
        return (
            <OutputList
                value={value}
                onChange={onChange}
                options={options}
            />
        );
    }
    if (kind === 'Condition') {
        return (
            <ConditionGroup
                value={value}
                onChange={onChange}
                allowExpression={options.allowExpression === true}
            />
        );
    }
    if (kind === 'Decisions') {
        return (
            <DecisionList
                value={value}
                onChange={onChange}
                allowExpression
            />
        );
    }
    if (kind === 'Timers') {
        return (
            <TimerList
                value={value}
                onChange={onChange}
                options={options}
            />
        );
    }
    if (kind === 'StringCollection') {
        return (
            <StringCollection value={value} onChange={onChange} />
        );
    }
    return null;
};

const structuredTitles = {
    VariableUpdates: 'Configure Variable Updates',
    ParentVariableUpdates: 'Configure Parent Variable Updates',
    InputUpdates: 'Configure Input Updates',
    MetadataUpdates: 'Configure Metadata Updates',
    Outputs: 'Configure Outputs',
    Condition: 'Configure Conditions',
    Decisions: 'Configure Decisions',
    Timers: 'Configure Timers',
    StringCollection: 'Configure Options',
};

export default function StructuredField({ kind, options, value, onChange }) {
    const field = useFieldPath();
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(() =>
        value === undefined ? undefined : structuredClone(value)
    );
    const title = structuredTitles[kind] || `Configure ${kind}`;
    const resolvedOptions = {
        ...options,
        systemOutputKeys: new Set(
            options?.enableStepCancellation && Array.isArray(value)
                ? value
                      .filter(isStepCancelledOutput)
                      .map((item) => item?.value?.referenceKey)
                : []
        ),
    };
    const validationErrors =
        kind === 'Outputs'
            ? [
                  getOutputError(
                  Array.isArray(draft) ? draft : [],
                  resolvedOptions
                  ),
              ].filter(Boolean)
            : kind === 'Condition'
              ? validateConditionGroup(draft)
              : kind === 'Decisions'
                ? validateDecisions(draft)
                : [];
    if (!structuredTitles[kind]) return null;

    return (
        <>
            <Button
                data-field-owner={field.owner}
                data-field-editor={field.path}
                width="100%"
                variant="outline"
                onClick={() => {
                    setDraft(
                        value === undefined
                            ? undefined
                            : structuredClone(value)
                    );
                    setOpen(true);
                }}
            >
                {title}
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
                                <Dialog.Title>{title}</Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                {renderStructuredEditor(
                                    kind,
                                    draft,
                                    setDraft,
                                    resolvedOptions
                                )}
                                {validationErrors.map((error) => (
                                    <Text
                                        key={error}
                                        color="red.600"
                                        fontSize="sm"
                                        mt={3}
                                    >
                                        {error}
                                    </Text>
                                ))}
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    disabled={
                                        validationErrors.length > 0
                                    }
                                    onClick={() => {
                                        onChange(
                                            kind === 'Outputs' &&
                                                Array.isArray(draft)
                                                ? draft.filter(
                                                      (item) =>
                                                          item?.value
                                                              ?.name
                                                  )
                                                : draft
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

export {
    createCondition,
    createConditionGroup,
    createDecision,
    createGuid,
    createInputUpdate,
    createMetadataUpdate,
    createOutput,
    createParentVariableUpdate,
    createTimer,
    createVariableUpdate,
};
