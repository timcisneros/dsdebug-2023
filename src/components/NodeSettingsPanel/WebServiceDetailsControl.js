import { useMemo, useState } from 'react';
import {
    Box,
    Button,
    Dialog,
    Flex,
    Input,
    NativeSelect,
    Portal,
    Text,
} from '@chakra-ui/react';
import { useWorkflowMetadata } from '../../contexts/NodeContext';
import {
    createSchemaVariableReference,
    flattenVariableSelections,
} from '../../utils/variableSchema';

const getVariableName = (parameter) =>
    parameter?.value?.type === 'Variable'
        ? parameter.value.value?.value || ''
        : '';

const requestWebServices = async (action, wsdl) => {
    const response = await fetch('/api/clm/web-services', {
        method: action === 'list' ? 'GET' : 'POST',
        headers:
            action === 'list'
                ? undefined
                : { 'Content-Type': 'application/json' },
        body:
            action === 'list'
                ? undefined
                : JSON.stringify({ action, wsdl }),
    });
    const payload = await response.json();
    if (!response.ok) {
        throw new Error(
            payload.error || 'Unable to load CLM web services.'
        );
    }
    return payload;
};

export default function WebServiceDetailsControl({ value, onChange }) {
    const { definedVariables } = useWorkflowMetadata();
    const [open, setOpen] = useState(false);
    const [view, setView] = useState('list');
    const [draft, setDraft] = useState({});
    const [wsdls, setWsdls] = useState([]);
    const [methods, setMethods] = useState([]);
    const [selectedWsdl, setSelectedWsdl] = useState(null);
    const [selectedMethod, setSelectedMethod] = useState(null);
    const [wsdlDetails, setWsdlDetails] = useState({
        Id: '',
        Name: '',
        Url: '',
    });
    const [configured, setConfigured] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const parameters = Array.isArray(draft.methodParameters)
        ? draft.methodParameters
        : [];
    const variableSelections = useMemo(
        () => flattenVariableSelections(definedVariables || []),
        [definedVariables]
    );

    const runRequest = async (action, wsdl) => {
        setLoading(true);
        setError('');
        try {
            const result = await requestWebServices(action, wsdl);
            setConfigured(result.configured === true);
            return result;
        } catch (requestError) {
            setError(
                requestError instanceof Error
                    ? requestError.message
                    : 'Unable to load CLM web services.'
            );
            return null;
        } finally {
            setLoading(false);
        }
    };

    const selectWsdl = async (wsdl) => {
        setSelectedWsdl(wsdl);
        setSelectedMethod(null);
        setMethods([]);
        const result = await runRequest('methods', wsdl);
        if (!result) return;
        setSelectedWsdl(result.wsdl);
        setMethods(result.methods);
        const currentMethod = result.methods.find(
            (method) =>
                result.wsdl.Id === value?.wsdlId &&
                method.Name === value?.methodName
        );
        if (currentMethod) {
            setSelectedMethod(currentMethod);
            setDraft(structuredClone(value));
        }
    };

    const openEditor = async () => {
        const nextDraft =
            value && typeof value === 'object'
                ? structuredClone(value)
                : {};
        setDraft(nextDraft);
        setOpen(true);
        setView('list');
        setError('');
        const result = await runRequest('list');
        if (!result) return;
        setWsdls(result.wsdls || []);
        const currentWsdl = (result.wsdls || []).find(
            (wsdl) => wsdl.Id === nextDraft.wsdlId
        );
        if (currentWsdl) await selectWsdl(currentWsdl);
    };

    const bindMethod = (method) => {
        setSelectedMethod(method);
        const canReuse =
            selectedWsdl?.Id === value?.wsdlId &&
            method.Name === value?.methodName &&
            value.methodParameters?.length ===
                method.Parameters.length &&
            method.Parameters.every(
                (parameter, index) =>
                    value.methodParameters[index]?.name ===
                    parameter.Name
            );
        setDraft({
            wsdlId: selectedWsdl.Id,
            methodName: method.Name,
            methodParameters: canReuse
                ? structuredClone(value.methodParameters)
                : method.Parameters.map((parameter) => ({
                      name: parameter.Name,
                      type: parameter.Type,
                      value: undefined,
                  })),
        });
        setView('parameters');
    };

    const updateParameter = (index, nextParameter) =>
        setDraft((current) => ({
            ...current,
            methodParameters: (
                current.methodParameters || []
            ).map((parameter, itemIndex) =>
                itemIndex === index ? nextParameter : parameter
            ),
        }));

    const consumeWsdl = async () => {
        const result = await runRequest('consume', wsdlDetails);
        if (!result) return;
        setWsdls((current) => [
            ...current.filter(
                (wsdl) => wsdl.Id !== result.wsdl.Id
            ),
            result.wsdl,
        ]);
        setSelectedWsdl(result.wsdl);
        setMethods(result.methods);
        setView('list');
    };

    return (
        <>
            <Button width="100%" variant="outline" onClick={openEditor}>
                {value?.wsdlId && value?.methodName
                    ? `${value.wsdlId}: ${value.methodName}`
                    : 'Configure Web Service'}
            </Button>
            <Dialog.Root
                open={open}
                onOpenChange={({ open: nextOpen }) =>
                    setOpen(nextOpen)
                }
                size="xl"
                placement="center"
            >
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content>
                            <Dialog.Header>
                                <Dialog.Title>
                                    Configure Web Service
                                </Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <Flex direction="column" gap={4}>
                                    {error && (
                                        <Text color="red.600">
                                            {error}
                                        </Text>
                                    )}
                                    {configured === false && (
                                        <Text color="gray.600">
                                            Live CLM web-service access is
                                            not configured.
                                        </Text>
                                    )}
                                    {view === 'list' && (
                                        <>
                                            <Flex
                                                justify="space-between"
                                                align="center"
                                            >
                                                <Text fontWeight="semibold">
                                                    WSDLs
                                                </Text>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() =>
                                                        setView('details')
                                                    }
                                                >
                                                    Add WSDL
                                                </Button>
                                            </Flex>
                                            {wsdls.map((wsdl) => (
                                                <Button
                                                    key={
                                                        wsdl.Id ||
                                                        wsdl.Url
                                                    }
                                                    variant={
                                                        selectedWsdl?.Id ===
                                                        wsdl.Id
                                                            ? 'solid'
                                                            : 'outline'
                                                    }
                                                    justifyContent="flex-start"
                                                    onClick={() =>
                                                        selectWsdl(wsdl)
                                                    }
                                                >
                                                    {wsdl.Name ||
                                                        wsdl.Url ||
                                                        wsdl.Id}
                                                </Button>
                                            ))}
                                            {selectedWsdl && (
                                                <Box>
                                                    <Text
                                                        fontWeight="semibold"
                                                        mb={2}
                                                    >
                                                        Methods
                                                    </Text>
                                                    <Flex
                                                        direction="column"
                                                        gap={2}
                                                    >
                                                        {methods.map(
                                                            (method) => (
                                                                <Button
                                                                    key={
                                                                        method.Name
                                                                    }
                                                                    variant="outline"
                                                                    justifyContent="flex-start"
                                                                    onClick={() =>
                                                                        bindMethod(
                                                                            method
                                                                        )
                                                                    }
                                                                >
                                                                    {
                                                                        method.Name
                                                                    }
                                                                    (
                                                                    {method.Parameters.map(
                                                                        (
                                                                            parameter
                                                                        ) =>
                                                                            `${parameter.Type} ${parameter.Name}`
                                                                    ).join(
                                                                        ', '
                                                                    )}
                                                                    )
                                                                </Button>
                                                            )
                                                        )}
                                                    </Flex>
                                                </Box>
                                            )}
                                        </>
                                    )}
                                    {view === 'details' && (
                                        <>
                                            <Input
                                                aria-label="WSDL name"
                                                placeholder="Name"
                                                value={wsdlDetails.Name}
                                                onChange={(event) =>
                                                    setWsdlDetails(
                                                        (current) => ({
                                                            ...current,
                                                            Name:
                                                                event
                                                                    .target
                                                                    .value,
                                                        })
                                                    )
                                                }
                                            />
                                            <Input
                                                aria-label="WSDL URL"
                                                placeholder="HTTPS WSDL URL"
                                                value={wsdlDetails.Url}
                                                onChange={(event) =>
                                                    setWsdlDetails(
                                                        (current) => ({
                                                            ...current,
                                                            Url:
                                                                event
                                                                    .target
                                                                    .value,
                                                        })
                                                    )
                                                }
                                            />
                                            <Flex gap={2}>
                                                <Button
                                                    loading={loading}
                                                    onClick={consumeWsdl}
                                                >
                                                    Load WSDL
                                                </Button>
                                                <Button
                                                    variant="outline"
                                                    onClick={() =>
                                                        setView('list')
                                                    }
                                                >
                                                    Cancel
                                                </Button>
                                            </Flex>
                                        </>
                                    )}
                                    {view === 'parameters' && (
                                        <>
                                            <Text fontWeight="semibold">
                                                {selectedMethod?.Name}
                                            </Text>
                                            {parameters.map(
                                                (parameter, index) => (
                                                    <Box
                                                        key={`${parameter.name}-${index}`}
                                                        borderWidth="1px"
                                                        p={3}
                                                    >
                                                        <Text
                                                            fontWeight="medium"
                                                            mb={2}
                                                        >
                                                            {
                                                                parameter.name
                                                            } (
                                                            {
                                                                parameter.type
                                                            }
                                                            )
                                                        </Text>
                                                        <NativeSelect.Root width="100%">
                                                            <NativeSelect.Field
                                                                aria-label={`Variable for ${parameter.name}`}
                                                                value={getVariableName(
                                                                    parameter
                                                                )}
                                                                onChange={(
                                                                    event
                                                                ) => {
                                                                    const selection =
                                                                        variableSelections.find(
                                                                            (
                                                                                candidate
                                                                            ) =>
                                                                                candidate.value ===
                                                                                event
                                                                                    .target
                                                                                    .value
                                                                        );
                                                                    updateParameter(
                                                                        index,
                                                                        {
                                                                            ...parameter,
                                                                            value: selection
                                                                                ? createSchemaVariableReference(
                                                                                      selection
                                                                                  )
                                                                                : undefined,
                                                                        }
                                                                    );
                                                                }}
                                                            >
                                                                <option value="">
                                                                    Select
                                                                    variable
                                                                </option>
                                                                {variableSelections.map(
                                                                    (selection) => (
                                                                        <option
                                                                            key={
                                                                                selection.value
                                                                            }
                                                                            value={
                                                                                selection.value
                                                                            }
                                                                        >
                                                                            {
                                                                                selection.label
                                                                            }
                                                                        </option>
                                                                    )
                                                                )}
                                                            </NativeSelect.Field>
                                                            <NativeSelect.Indicator />
                                                        </NativeSelect.Root>
                                                    </Box>
                                                )
                                            )}
                                            <Button
                                                variant="outline"
                                                onClick={() =>
                                                    setView('list')
                                                }
                                            >
                                                Back
                                            </Button>
                                        </>
                                    )}
                                </Flex>
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    disabled={
                                        !draft.wsdlId ||
                                        !draft.methodName
                                    }
                                    onClick={() => {
                                        onChange(draft);
                                        setOpen(false);
                                    }}
                                >
                                    Done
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
