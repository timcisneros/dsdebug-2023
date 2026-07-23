import { Box, Button, Flex, Input, NativeSelect, Text } from '@chakra-ui/react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';

const createGuid = () =>
    globalThis.crypto?.randomUUID?.() ||
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
        const random = Math.floor(Math.random() * 16);
        const value = character === 'x' ? random : (random & 0x3) | 0x8;
        return value.toString(16);
    });

const readTypedValue = (value) => {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'object') return String(value);
    if (typeof value.code === 'string') return value.code;
    if (Object.hasOwn(value, 'value')) return readTypedValue(value.value);
    return '';
};

const replaceTypedValue = (currentValue, nextValue) => {
    if (
        currentValue &&
        typeof currentValue === 'object' &&
        typeof currentValue.code === 'string'
    ) {
        return { ...currentValue, code: nextValue };
    }
    if (
        currentValue &&
        typeof currentValue === 'object' &&
        Object.hasOwn(currentValue, 'value')
    ) {
        return {
            ...currentValue,
            value: replaceTypedValue(currentValue.value, nextValue),
        };
    }
    return nextValue;
};

const replaceAt = (items, index, replacement) =>
    items.map((item, itemIndex) =>
        itemIndex === index ? replacement : item
    );

const Section = ({ title, children, onRemove }) => (
    <Box width="100%" borderWidth="1px" borderColor="gray.200" p={3}>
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
    </Box>
);

const LabeledInput = ({ label, value, onChange, type = 'text' }) => (
    <Box width="100%">
        <Text as="label" display="block" fontSize="sm" mb={1}>
            {label}
        </Text>
        <Input
            type={type}
            value={value ?? ''}
            onChange={(event) => onChange(event.target.value)}
        />
    </Box>
);

const AddButton = ({ children, onClick }) => (
    <Button width="100%" size="sm" variant="outline" onClick={onClick}>
        <FiPlus />
        {children}
    </Button>
);

const createInputUpdate = () => ({
    inputName: '',
    inputValue: { type: 'String', value: '' },
});

const createVariableUpdate = () => ({
    variableToConfigure: {
        type: 'Variable',
        value: { type: 'String', value: '' },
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

const createCondition = () => ({
    leftOperand: { type: 'Variable', value: { type: 'String', value: '' } },
    comparisonOperator: 'equals',
    rightOperand: { type: 'String', value: '' },
    guid: createGuid(),
});

const createConditionGroup = () => ({
    conditions: [createCondition()],
    logicalOperator: '',
    guid: createGuid(),
});

const createDecision = () => ({
    condition: createConditionGroup(),
    output: createOutput(),
});

const createTimer = () => ({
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
    calendar: { type: 'String', value: 'Business Hour' },
    recurring: '',
    output: {
        type: 'Output',
        value: { name: 'Timeout - Action', referenceKey: createGuid() },
    },
});

const PairList = ({ value, onChange, variableUpdates = false }) => {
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
                return (
                    <Section
                        key={item.guid || index}
                        title={`${variableUpdates ? 'Variable' : 'Value'} ${index + 1}`}
                        onRemove={() =>
                            onChange(items.filter((_, itemIndex) => itemIndex !== index))
                        }
                    >
                        <LabeledInput
                            label={variableUpdates ? 'Variable' : 'Target Identifier'}
                            value={readTypedValue(item[nameKey])}
                            onChange={(nextValue) =>
                                onChange(
                                    replaceAt(items, index, {
                                        ...item,
                                        [nameKey]: replaceTypedValue(
                                            item[nameKey],
                                            nextValue
                                        ),
                                    })
                                )
                            }
                        />
                        <LabeledInput
                            label="Value"
                            value={readTypedValue(item[valueKey])}
                            onChange={(nextValue) =>
                                onChange(
                                    replaceAt(items, index, {
                                        ...item,
                                        [valueKey]: replaceTypedValue(
                                            item[valueKey],
                                            nextValue
                                        ),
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
    const updateMetadataProperty = (item, property, nextValue) => {
        const metadataValues = item.metadataToConfigure?.value || [];
        const firstMetadata = metadataValues[0] || {
            type: 'Object',
            value: { name: '', groupName: '', setName: null },
        };
        return {
            ...item,
            metadataToConfigure: {
                ...(item.metadataToConfigure || { type: 'MetadataField' }),
                value: [
                    {
                        ...firstMetadata,
                        value: {
                            ...(firstMetadata.value || {}),
                            [property]: nextValue ||
                                (property === 'setName' ? null : ''),
                        },
                    },
                    ...metadataValues.slice(1),
                ],
            },
        };
    };
    return (
        <Flex direction="column" gap={3} width="100%">
            {items.map((item, index) => {
                const metadata =
                    item.metadataToConfigure?.value?.[0]?.value || {};
                return (
                    <Section
                        key={index}
                        title={`Metadata ${index + 1}`}
                        onRemove={() =>
                            onChange(items.filter((_, itemIndex) => itemIndex !== index))
                        }
                    >
                        {['groupName', 'setName', 'name'].map((property) => (
                            <LabeledInput
                                key={property}
                                label={{
                                    groupName: 'Group',
                                    setName: 'Set',
                                    name: 'Field',
                                }[property]}
                                value={metadata[property] ?? ''}
                                onChange={(nextValue) =>
                                    onChange(
                                        replaceAt(
                                            items,
                                            index,
                                            updateMetadataProperty(
                                                item,
                                                property,
                                                nextValue
                                            )
                                        )
                                    )
                                }
                            />
                        ))}
                        <LabeledInput
                            label="Value"
                            value={readTypedValue(item.variableValue)}
                            onChange={(nextValue) =>
                                onChange(
                                    replaceAt(items, index, {
                                        ...item,
                                        variableValue: replaceTypedValue(
                                            item.variableValue,
                                            nextValue
                                        ),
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

const OutputList = ({ value, onChange }) => {
    const items = Array.isArray(value) ? value : [];
    return (
        <Flex direction="column" gap={3} width="100%">
            {items.map((item, index) => (
                <Section
                    key={item.value?.referenceKey || index}
                    title={`Output ${index + 1}`}
                    onRemove={() =>
                        onChange(items.filter((_, itemIndex) => itemIndex !== index))
                    }
                >
                    <LabeledInput
                        label="Name"
                        value={item.value?.name}
                        onChange={(name) =>
                            onChange(
                                replaceAt(items, index, {
                                    ...item,
                                    value: { ...item.value, name },
                                })
                            )
                        }
                    />
                </Section>
            ))}
            <AddButton onClick={() => onChange([...items, createOutput()])}>
                Add Output
            </AddButton>
        </Flex>
    );
};

const ConditionGroup = ({ value, onChange }) => {
    const group = value || createConditionGroup();
    const conditions = Array.isArray(group.conditions) ? group.conditions : [];
    const updateCondition = (index, property, nextValue) => {
        const condition = conditions[index];
        const updatedCondition = ['leftOperand', 'rightOperand'].includes(property)
            ? {
                  ...condition,
                  [property]: replaceTypedValue(condition[property], nextValue),
              }
            : { ...condition, [property]: nextValue };
        onChange({
            ...group,
            conditions: replaceAt(conditions, index, updatedCondition),
        });
    };
    return (
        <Flex direction="column" gap={3} width="100%">
            {conditions.length > 1 && (
                <NativeSelect.Root width="100%">
                    <NativeSelect.Field
                        aria-label="Logical operator"
                        value={group.logicalOperator || 'and'}
                        onChange={(event) =>
                            onChange({
                                ...group,
                                logicalOperator: event.target.value,
                            })
                        }
                    >
                        <option value="and">All conditions (AND)</option>
                        <option value="or">Any condition (OR)</option>
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
            )}
            {conditions.map((condition, index) => (
                <Section
                    key={condition.guid || index}
                    title={`Condition ${index + 1}`}
                    onRemove={
                        conditions.length > 1
                            ? () =>
                                  onChange({
                                      ...group,
                                      conditions: conditions.filter(
                                          (_, itemIndex) => itemIndex !== index
                                      ),
                                  })
                            : undefined
                    }
                >
                    <LabeledInput
                        label="Left operand"
                        value={readTypedValue(condition.leftOperand)}
                        onChange={(nextValue) =>
                            updateCondition(index, 'leftOperand', nextValue)
                        }
                    />
                    <NativeSelect.Root width="100%">
                        <NativeSelect.Field
                            aria-label="Comparison operator"
                            value={condition.comparisonOperator || 'equals'}
                            onChange={(event) =>
                                updateCondition(
                                    index,
                                    'comparisonOperator',
                                    event.target.value
                                )
                            }
                        >
                            {[
                                'equals',
                                'notEquals',
                                'contains',
                                'doesNotContain',
                                'startsWith',
                                'endsWith',
                                'greaterThan',
                                'greaterThanOrEqual',
                                'lessThan',
                                'lessThanOrEqual',
                                'isEmpty',
                                'isNotEmpty',
                            ].map((operator) => (
                                <option key={operator} value={operator}>
                                    {operator}
                                </option>
                            ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                    </NativeSelect.Root>
                    {!['isEmpty', 'isNotEmpty'].includes(
                        condition.comparisonOperator
                    ) && (
                        <LabeledInput
                            label="Right operand"
                            value={readTypedValue(condition.rightOperand)}
                            onChange={(nextValue) =>
                                updateCondition(index, 'rightOperand', nextValue)
                            }
                        />
                    )}
                </Section>
            ))}
            <AddButton
                onClick={() =>
                    onChange({
                        ...group,
                        conditions: [...conditions, createCondition()],
                    })
                }
            >
                Add Condition
            </AddButton>
        </Flex>
    );
};

const DecisionList = ({ value, onChange }) => {
    const decisionValue = value || {};
    const decisions = Array.isArray(decisionValue.decisions)
        ? decisionValue.decisions
        : [];
    return (
        <Flex direction="column" gap={3} width="100%">
            {decisions.map((decision, index) => (
                <Section
                    key={decision.output?.value?.referenceKey || index}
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
                        value={decision.condition}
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
                            ...(decisionValue.elseOutput || createOutput()),
                            value: {
                                ...(decisionValue.elseOutput?.value ||
                                    createOutput().value),
                                name,
                            },
                        },
                    })
                }
            />
        </Flex>
    );
};

const TimerList = ({ value, onChange }) => {
    const timers = Array.isArray(value) ? value : [];
    const units = ['months', 'weeks', 'days', 'hours', 'minutes', 'seconds'];
    return (
        <Flex direction="column" gap={3} width="100%">
            {timers.map((timer, index) => (
                <Section
                    key={timer.output?.value?.referenceKey || index}
                    title={`Timer ${index + 1}`}
                    onRemove={() =>
                        onChange(timers.filter((_, itemIndex) => itemIndex !== index))
                    }
                >
                    {units.map((unit) => (
                        <LabeledInput
                            key={unit}
                            label={unit[0].toUpperCase() + unit.slice(1)}
                            type="number"
                            value={timer.initial?.value?.[unit] ?? 0}
                            onChange={(nextValue) =>
                                onChange(
                                    replaceAt(timers, index, {
                                        ...timer,
                                        initial: {
                                            ...timer.initial,
                                            value: {
                                                ...timer.initial?.value,
                                                [unit]: Number(nextValue),
                                            },
                                        },
                                    })
                                )
                            }
                        />
                    ))}
                    <LabeledInput
                        label="Calendar"
                        value={timer.calendar?.value}
                        onChange={(nextValue) =>
                            onChange(
                                replaceAt(timers, index, {
                                    ...timer,
                                    calendar: {
                                        ...(timer.calendar || { type: 'String' }),
                                        value: nextValue,
                                    },
                                })
                            )
                        }
                    />
                    <LabeledInput
                        label="Recurring"
                        value={readTypedValue(timer.recurring)}
                        onChange={(nextValue) =>
                            onChange(
                                replaceAt(timers, index, {
                                    ...timer,
                                    recurring: replaceTypedValue(
                                        timer.recurring,
                                        nextValue
                                    ),
                                })
                            )
                        }
                    />
                    <LabeledInput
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
                    />
                </Section>
            ))}
            <AddButton onClick={() => onChange([...timers, createTimer()])}>
                Add Timer
            </AddButton>
        </Flex>
    );
};

export default function StructuredField({ kind, value, onChange }) {
    if (kind === 'VariableUpdates') {
        return <PairList value={value} onChange={onChange} variableUpdates />;
    }
    if (kind === 'InputUpdates') {
        return <PairList value={value} onChange={onChange} />;
    }
    if (kind === 'MetadataUpdates') {
        return <MetadataList value={value} onChange={onChange} />;
    }
    if (kind === 'Outputs') {
        return <OutputList value={value} onChange={onChange} />;
    }
    if (kind === 'Condition') {
        return <ConditionGroup value={value} onChange={onChange} />;
    }
    if (kind === 'Decisions') {
        return <DecisionList value={value} onChange={onChange} />;
    }
    if (kind === 'Timers') {
        return <TimerList value={value} onChange={onChange} />;
    }
    return null;
}

export {
    createCondition,
    createConditionGroup,
    createDecision,
    createGuid,
    createInputUpdate,
    createMetadataUpdate,
    createOutput,
    createTimer,
    createVariableUpdate,
    readTypedValue,
    replaceTypedValue,
};
