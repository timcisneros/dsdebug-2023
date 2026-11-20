import {
    Button,
    Flex,
    NativeSelect,
} from '@chakra-ui/react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import { FieldAnchor } from './FieldNavigation';
import { useWorkflowMetadata } from '../../contexts/NodeContext';
import {
    createVariableReference,
    isAllowedOutputVariable,
} from '../../utils/outputVariableValue';

const VariableSelect = ({
    variables,
    value,
    onChange,
    onRemove,
}) => {
    const storedName = typeof value === 'string' ? value : value?.value;
    const referencedVariable = variables.find(
        (variable) => variable.value.name === storedName
    );
    return (
        <Flex gap={2} width="100%">
            <NativeSelect.Root flex="1">
                <NativeSelect.Field
                    aria-label="Workflow variable"
                    value={storedName || ''}
                    onChange={(event) => {
                        const variable = variables.find(
                            (candidate) =>
                                candidate.value.name ===
                                event.target.value
                        );
                        if (variable) {
                            onChange(
                                typeof value === 'string' ? variable.value.name : createVariableReference(variable)
                            );
                        }
                    }}
                >
                    <option value="" />
                    {!referencedVariable && storedName && (
                        <option value={storedName}>
                            {storedName}
                        </option>
                    )}
                    {variables.map((variable) => (
                        <option
                            key={variable.value.name}
                            value={variable.value.name}
                        >
                            {variable.value.name} (
                            {variable.value.displayType})
                        </option>
                    ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
            </NativeSelect.Root>
            {onRemove && (
                <Button
                    aria-label="Remove variable"
                    size="sm"
                    variant="ghost"
                    onClick={onRemove}
                >
                    <FiTrash2 />
                </Button>
            )}
        </Flex>
    );
};

export default function ExistingVariableControl({
    control,
    value,
    onChange,
}) {
    const { definedVariables } = useWorkflowMetadata();
    const variables = (definedVariables || []).filter((variable) =>
        isAllowedOutputVariable(variable, control)
    );
    const values = control.collection
        ? Array.isArray(value)
            ? value
            : []
        : [value];

    if (!control.collection) {
        return (
            <VariableSelect
                variables={variables}
                value={values[0]}
                onChange={onChange}
            />
        );
    }

    return (
        <Flex direction="column" gap={2} width="100%">
            {values.map((item, index) => (
                <FieldAnchor key={`${item?.type || 'variable'}-${item?.value || index}`} path={String(index)}>
                <VariableSelect
                    variables={variables}
                    value={item}
                    onChange={(nextValue) =>
                        onChange(
                            values.map((current, itemIndex) =>
                                itemIndex === index
                                    ? nextValue
                                    : current
                            )
                        )
                    }
                    onRemove={() =>
                        onChange(
                            values.filter(
                                (_, itemIndex) =>
                                    itemIndex !== index
                            )
                        )
                    }
                />
                </FieldAnchor>
            ))}
            <Button
                size="sm"
                variant="outline"
                onClick={() => onChange([...values, null])}
            >
                <FiPlus />
                Add Variable
            </Button>
        </Flex>
    );
}
