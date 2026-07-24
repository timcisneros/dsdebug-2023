import { useState } from 'react';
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
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import { useWorkflowMetadata } from '../../contexts/NodeContext';
import {
    createChooserReference,
    getChooserSource,
    readChooserValue,
} from '../../utils/springCMChooserValue';
import {
    createESignatureDocument,
    getESignatureDocumentSelection,
    isESignatureDocumentComplete,
    setESignatureDocumentSelection,
    setESignatureDocumentTemplates,
} from '../../utils/eSignatureDocumentValue';
import { getTenantReferenceLabel } from '../../utils/tenantReferenceCatalog';
import TenantCatalogSearch from './TenantCatalogSearch';

const documentControl = {
    chooserKind: 'document',
    sources: ['path', 'variable', 'specific'],
};

const variableTypes = new Set([
    'Text',
    'Content',
    'Document',
    'CustomXml',
    'Iterator',
    'IdList',
]);

const sourceLabels = {
    path: 'Use a path',
    variable: 'Use a variable',
    specific: 'Use a specific document',
    preserved: 'Existing CLM document reference',
};

export default function ESignatureDocumentsControl({
    value,
    onChange,
}) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(() =>
        Array.isArray(value) ? structuredClone(value) : []
    );
    const { definedVariables } = useWorkflowMetadata();
    const variables = (definedVariables || []).filter((variable) =>
        variableTypes.has(variable.value?.displayType)
    );
    const updateItem = (index, nextItem) =>
        setDraft((items) =>
            items.map((item, itemIndex) =>
                itemIndex === index ? nextItem : item
            )
        );
    const complete =
        draft.length > 0 &&
        draft.every(isESignatureDocumentComplete);

    return (
        <>
            <Button
                width="100%"
                variant="outline"
                onClick={() => {
                    setDraft(
                        Array.isArray(value)
                            ? structuredClone(value)
                            : []
                    );
                    setOpen(true);
                }}
            >
                Configure Documents and Templates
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
                                    Configure Documents and Templates
                                </Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <Flex
                                    direction="column"
                                    gap={3}
                                    width="100%"
                                >
                                    {draft.map((item, index) => {
                                        const selection =
                                            getESignatureDocumentSelection(
                                                item
                                            );
                                        const source = selection
                                            ? getChooserSource(
                                                  selection,
                                                  documentControl
                                              )
                                            : 'specific';
                                        const templates =
                                            item?.value
                                                ?.esignatureTemplates
                                                ?.value || [];
                                        return (
                                            <Box
                                                key={
                                                    item?.value
                                                        ?.document
                                                        ?.value?.[0]
                                                        ?.value?.value ||
                                                    index
                                                }
                                                borderWidth="1px"
                                                borderColor="gray.200"
                                                p={3}
                                            >
                                                <Flex
                                                    align="center"
                                                    gap={2}
                                                    mb={3}
                                                >
                                                    <Text
                                                        flex="1"
                                                        fontWeight="semibold"
                                                    >
                                                        Document{' '}
                                                        {index + 1}
                                                    </Text>
                                                    <Button
                                                        aria-label={`Remove document ${index + 1}`}
                                                        size="xs"
                                                        variant="ghost"
                                                        onClick={() =>
                                                            setDraft(
                                                                draft.filter(
                                                                    (
                                                                        _,
                                                                        itemIndex
                                                                    ) =>
                                                                        itemIndex !==
                                                                        index
                                                                )
                                                            )
                                                        }
                                                    >
                                                        <FiTrash2 />
                                                    </Button>
                                                </Flex>
                                                <NativeSelect.Root
                                                    width="100%"
                                                    mb={2}
                                                >
                                                    <NativeSelect.Field
                                                        aria-label="Document source"
                                                        value={
                                                            source
                                                        }
                                                        disabled={
                                                            source ===
                                                            'preserved'
                                                        }
                                                        onChange={(
                                                            event
                                                        ) =>
                                                            updateItem(
                                                                index,
                                                                setESignatureDocumentSelection(
                                                                    item,
                                                                    createChooserReference(
                                                                        event
                                                                            .target
                                                                            .value,
                                                                        ''
                                                                    )
                                                                )
                                                            )
                                                        }
                                                    >
                                                        {source ===
                                                            'preserved' && (
                                                            <option value="preserved">
                                                                {
                                                                    sourceLabels.preserved
                                                                }
                                                            </option>
                                                        )}
                                                        {documentControl.sources.map(
                                                            (
                                                                option
                                                            ) => (
                                                                <option
                                                                    key={
                                                                        option
                                                                    }
                                                                    value={
                                                                        option
                                                                    }
                                                                >
                                                                    {
                                                                        sourceLabels[
                                                                            option
                                                                        ]
                                                                    }
                                                                </option>
                                                            )
                                                        )}
                                                    </NativeSelect.Field>
                                                    <NativeSelect.Indicator />
                                                </NativeSelect.Root>
                                                {source ===
                                                'variable' ? (
                                                    <NativeSelect.Root width="100%">
                                                        <NativeSelect.Field
                                                            aria-label="Document variable"
                                                            value={readChooserValue(
                                                                selection
                                                            )}
                                                            onChange={(
                                                                event
                                                            ) => {
                                                                const variable =
                                                                    variables.find(
                                                                        (
                                                                            candidate
                                                                        ) =>
                                                                            candidate
                                                                                .value
                                                                                .name ===
                                                                            event
                                                                                .target
                                                                                .value
                                                                    );
                                                                updateItem(
                                                                    index,
                                                                    setESignatureDocumentSelection(
                                                                        item,
                                                                        createChooserReference(
                                                                            'variable',
                                                                            event
                                                                                .target
                                                                                .value,
                                                                            variable?.type ||
                                                                                'String'
                                                                        )
                                                                    )
                                                                );
                                                            }}
                                                        >
                                                            <option value="" />
                                                            {variables.map(
                                                                (
                                                                    variable
                                                                ) => (
                                                                    <option
                                                                        key={
                                                                            variable
                                                                                .value
                                                                                .name
                                                                        }
                                                                        value={
                                                                            variable
                                                                                .value
                                                                                .name
                                                                        }
                                                                    >
                                                                        {
                                                                            variable
                                                                                .value
                                                                                .name
                                                                        }
                                                                    </option>
                                                                )
                                                            )}
                                                        </NativeSelect.Field>
                                                        <NativeSelect.Indicator />
                                                    </NativeSelect.Root>
                                                ) : source ===
                                                  'path' ? (
                                                    <Input
                                                        aria-label="Document path"
                                                        value={readChooserValue(
                                                            selection
                                                        )}
                                                        onChange={(
                                                            event
                                                        ) =>
                                                            updateItem(
                                                                index,
                                                                setESignatureDocumentSelection(
                                                                    item,
                                                                    createChooserReference(
                                                                        'path',
                                                                        event
                                                                            .target
                                                                            .value
                                                                    )
                                                                )
                                                            )
                                                        }
                                                    />
                                                ) : source ===
                                                  'specific' ? (
                                                    <TenantCatalogSearch
                                                        kind="document"
                                                        onSelect={(
                                                            reference
                                                        ) =>
                                                            updateItem(
                                                                index,
                                                                setESignatureDocumentSelection(
                                                                    item,
                                                                    reference
                                                                )
                                                            )
                                                        }
                                                    />
                                                ) : (
                                                    <Text
                                                        fontSize="sm"
                                                        color="gray.600"
                                                    >
                                                        The imported
                                                        document reference
                                                        is preserved.
                                                    </Text>
                                                )}
                                                <Text
                                                    mt={3}
                                                    mb={1}
                                                    fontSize="sm"
                                                    fontWeight="semibold"
                                                >
                                                    DocuSign Templates
                                                </Text>
                                                {templates.map(
                                                    (
                                                        template,
                                                        templateIndex
                                                    ) => (
                                                        <Flex
                                                            key={JSON.stringify(
                                                                template
                                                            )}
                                                            align="center"
                                                            gap={2}
                                                            mb={1}
                                                        >
                                                            <Text
                                                                flex="1"
                                                                fontSize="sm"
                                                            >
                                                                {getTenantReferenceLabel(
                                                                    template
                                                                )}
                                                            </Text>
                                                            <Button
                                                                aria-label={`Remove template ${templateIndex + 1}`}
                                                                size="xs"
                                                                variant="ghost"
                                                                onClick={() =>
                                                                    updateItem(
                                                                        index,
                                                                        setESignatureDocumentTemplates(
                                                                            item,
                                                                            templates.filter(
                                                                                (
                                                                                    _,
                                                                                    itemIndex
                                                                                ) =>
                                                                                    itemIndex !==
                                                                                    templateIndex
                                                                            )
                                                                        )
                                                                    )
                                                                }
                                                            >
                                                                <FiTrash2 />
                                                            </Button>
                                                        </Flex>
                                                    )
                                                )}
                                                <TenantCatalogSearch
                                                    kind="esignatureTemplate"
                                                    onSelect={(
                                                        reference
                                                    ) =>
                                                        updateItem(
                                                            index,
                                                            setESignatureDocumentTemplates(
                                                                item,
                                                                [
                                                                    ...templates,
                                                                    reference,
                                                                ]
                                                            )
                                                        )
                                                    }
                                                />
                                            </Box>
                                        );
                                    })}
                                    <Button
                                        width="100%"
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                            setDraft([
                                                ...draft,
                                                createESignatureDocument(),
                                            ])
                                        }
                                    >
                                        <FiPlus />
                                        Add Document
                                    </Button>
                                    {!complete &&
                                        draft.length > 0 && (
                                            <Text
                                                color="red.600"
                                                fontSize="sm"
                                            >
                                                Select a document for
                                                every entry.
                                            </Text>
                                        )}
                                </Flex>
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    disabled={
                                        draft.length > 0 &&
                                        !complete
                                    }
                                    onClick={() => {
                                        onChange(
                                            draft.length > 0
                                                ? draft
                                                : undefined
                                        );
                                        setOpen(false);
                                    }}
                                >
                                    Save
                                </Button>
                                <Button
                                    variant="outline"
                                    onClick={() =>
                                        setOpen(false)
                                    }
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
