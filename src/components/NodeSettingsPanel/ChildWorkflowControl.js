import {
    Box,
    Flex,
    Input,
    NativeSelect,
} from '@chakra-ui/react';
import {
    getReferenceMode,
    replaceReferenceMode,
} from '../../utils/eSignatureRecipientValue';
import TenantCatalogSearch from './TenantCatalogSearch';
import ExpressionBuilder from './ExpressionBuilder';

export default function ChildWorkflowControl({ value, onChange }) {
    const definition = value || {};
    const name = definition.name ?? '';
    const mode = getReferenceMode(name);
    const updateName = (nextName) =>
        onChange({ ...definition, name: nextName });

    return (
        <Flex direction="column" gap={2} width="100%">
            <NativeSelect.Root width="100%">
                <NativeSelect.Field
                    aria-label="Child workflow source"
                    value={mode}
                    onChange={(event) =>
                        updateName(
                            replaceReferenceMode(
                                typeof name === 'object'
                                    ? name
                                    : { type: 'String', value: name },
                                event.target.value
                            )
                        )
                    }
                >
                    <option value="literal">Workflow name</option>
                    <option value="expression">Expression</option>
                </NativeSelect.Field>
                <NativeSelect.Indicator />
            </NativeSelect.Root>
            {mode === 'expression' ? (
                <Box
                    borderWidth="1px"
                    p={2}
                    whiteSpace="pre-wrap"
                    fontFamily="mono"
                    fontSize="sm"
                >
                    {name.value?.code || 'Empty expression'}
                </Box>
            ) : (
                <Input
                    aria-label="Child workflow name"
                    value={
                        typeof name === 'string'
                            ? name
                            : name.value || ''
                    }
                    onChange={(event) =>
                        updateName(event.target.value)
                    }
                />
            )}
            {mode === 'literal' && (
                <Box width="100%">
                    <Input
                        aria-label="Child workflow version"
                        placeholder="Version (blank uses the published version)"
                        value={definition.version || ''}
                        onChange={(event) => {
                            const nextDefinition = {
                                ...definition,
                            };
                            if (event.target.value) {
                                nextDefinition.version =
                                    event.target.value;
                            } else {
                                delete nextDefinition.version;
                            }
                            onChange(nextDefinition);
                        }}
                    />
                </Box>
            )}
            <Flex justify="flex-end">
                <ExpressionBuilder
                    label="Child workflow"
                    value={name}
                    onSave={(expression) =>
                        updateName({
                            ...name,
                            type: 'Expression',
                            value: expression,
                        })
                    }
                    onClear={() =>
                        updateName('')
                    }
                />
            </Flex>
            <TenantCatalogSearch
                kind="workflow"
                onSelect={(reference) => onChange(reference)}
            />
        </Flex>
    );
}
