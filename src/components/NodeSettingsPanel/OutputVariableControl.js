import { useMemo, useState } from 'react';
import {
    Button,
    Field,
    Flex,
    Input,
    NativeSelect,
    RadioGroup,
    Text,
} from '@chakra-ui/react';
import {
    useWorkflowActions,
    useWorkflowMetadata,
} from '../../contexts/NodeContext';
import { varDataMapping } from '../SidePanel/Variables/varData';
import {
    createVariableDefinition,
    createVariableReference,
    isAllowedOutputVariable,
} from '../../utils/outputVariableValue';

const variableTypeLabels = {
    Actor: 'Actor',
    CustomXml: 'Custom XML',
    Document: 'Document',
    Folder: 'Folder',
    Number: 'Number',
    Text: 'Text',
};

export default function OutputVariableControl({
    control,
    value,
    onChange,
}) {
    const { definedVariables } = useWorkflowMetadata();
    const { createDefinedVariable } = useWorkflowActions();
    const variables = useMemo(
        () =>
            (definedVariables || []).filter((variable) =>
                isAllowedOutputVariable(variable, control)
            ),
        [control, definedVariables]
    );
    const referencedVariable = variables.find(
        (variable) => variable.value.name === value?.value
    );
    const [mode, setMode] = useState('existing');
    const [newName, setNewName] = useState('');
    const [newType, setNewType] = useState(control.variableTypes[0]);
    const [error, setError] = useState('');

    const createVariable = () => {
        const template = varDataMapping[newType]?.value;
        if (!template) {
            setError(`Unsupported variable type: ${newType}`);
            return;
        }
        const variable = createVariableDefinition(
            template,
            newName,
            newType
        );
        const result = createDefinedVariable(variable);
        if (!result.ok) {
            setError(result.error);
            return;
        }
        onChange(createVariableReference(variable));
        setNewName('');
        setError('');
        setMode('existing');
    };

    return (
        <Flex direction="column" gap={3} width="100%">
            <RadioGroup.Root
                value={mode}
                onValueChange={({ value: nextMode }) => {
                    setMode(nextMode);
                    setError('');
                }}
            >
                <Flex gap={4}>
                    <RadioGroup.Item value="existing">
                        <RadioGroup.ItemHiddenInput />
                        <RadioGroup.ItemIndicator />
                        <RadioGroup.ItemText>
                            Use existing variable
                        </RadioGroup.ItemText>
                    </RadioGroup.Item>
                    <RadioGroup.Item value="new">
                        <RadioGroup.ItemHiddenInput />
                        <RadioGroup.ItemIndicator />
                        <RadioGroup.ItemText>
                            Make a new variable
                        </RadioGroup.ItemText>
                    </RadioGroup.Item>
                </Flex>
            </RadioGroup.Root>
            {mode === 'existing' ? (
                <NativeSelect.Root width="100%">
                    <NativeSelect.Field
                        aria-label="Output variable"
                        value={referencedVariable?.value.name || value?.value || ''}
                        onChange={(event) => {
                            const variable = variables.find(
                                (candidate) =>
                                    candidate.value.name === event.target.value
                            );
                            if (variable) {
                                onChange(
                                    createVariableReference(variable)
                                );
                            }
                        }}
                    >
                        <option value="" />
                        {!referencedVariable && value?.value && (
                            <option value={value.value}>
                                {value.value} (unavailable)
                            </option>
                        )}
                        {variables.map((variable) => (
                            <option
                                key={variable.value.name}
                                value={variable.value.name}
                            >
                                {variable.value.name} (
                                {variableTypeLabels[
                                    variable.value.displayType
                                ] || variable.value.displayType})
                            </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
            ) : (
                <Field.Root invalid={Boolean(error)}>
                    <Flex gap={2} width="100%">
                        <Input
                            aria-label="New output variable name"
                            value={newName}
                            onChange={(event) =>
                                setNewName(event.target.value)
                            }
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault();
                                    createVariable();
                                }
                            }}
                        />
                        {control.variableTypes.length > 1 && (
                            <NativeSelect.Root width="10rem">
                                <NativeSelect.Field
                                    aria-label="New output variable type"
                                    value={newType}
                                    onChange={(event) =>
                                        setNewType(event.target.value)
                                    }
                                >
                                    {control.variableTypes.map((type) => (
                                        <option key={type} value={type}>
                                            {variableTypeLabels[type] || type}
                                        </option>
                                    ))}
                                </NativeSelect.Field>
                                <NativeSelect.Indicator />
                            </NativeSelect.Root>
                        )}
                        <Button
                            onClick={createVariable}
                            disabled={!newName}
                        >
                            Create
                        </Button>
                    </Flex>
                    {error && <Text color="red.600">{error}</Text>}
                </Field.Root>
            )}
        </Flex>
    );
}
