import { useState } from 'react';
import {
    Box,
    Button,
    Dialog,
    Flex,
    NativeSelect,
    Portal,
    Text,
} from '@chakra-ui/react';
import { FiTrash2 } from 'react-icons/fi';
import {
    useWorkflowActions,
    useWorkflowMetadata,
} from '../../contexts/NodeContext';
import { createChooserReference } from '../../utils/springCMChooserValue';
import TenantCatalogSearch from './TenantCatalogSearch';
import {
    collectDocumentAttributeItems,
    collectTypedReferenceItems,
    getTenantReferenceLabel,
    isSameTenantReference,
} from '../../utils/tenantReferenceCatalog';

const chooserTitles = {
    documentAttribute: 'Select Document Attributes',
    metadataGroup: 'Select Metadata Groups',
    esignatureTemplate: 'Add DocuSign Template',
    form: 'Select Forms',
    docLauncherForm: 'Select Document Generation Form',
};

export default function TenantReferenceControl({
    control,
    value,
    onChange,
}) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(() =>
        value === undefined ? undefined : structuredClone(value)
    );
    const { getData } = useWorkflowActions();
    const { definedVariables } = useWorkflowMetadata();
    const isDocumentAttribute =
        control.chooserKind === 'documentAttribute';
    const isDocumentAttributeVariable =
        isDocumentAttribute && draft?.[0]?.type === 'Variable';
    const collection = control.collection;
    const selectedItems = isDocumentAttribute
        ? isDocumentAttributeVariable
            ? [draft[0]]
            : Array.isArray(draft?.[0]?.value?.values)
              ? draft[0].value.values
              : []
        : collection
        ? Array.isArray(draft)
            ? draft
            : []
        : draft
          ? [draft]
          : [];
    const isVariableSelection =
        selectedItems.length === 1 &&
        selectedItems[0]?.type === 'Variable';
    const catalogItems = isDocumentAttribute
        ? collectDocumentAttributeItems(getData())
        : collectTypedReferenceItems(
              getData(),
              control.schemaType
          );
    const availableItems = catalogItems.filter(
        (candidate) =>
            !selectedItems.some((selected) =>
                isSameTenantReference(selected, candidate)
            )
    );
    const variableDisplayTypes = {
        form: ['Text', 'Content', 'CustomXml'],
        documentAttribute: ['Text'],
    }[control.chooserKind];
    const fieldVariables =
        variableDisplayTypes
            ? (definedVariables || []).filter((variable) =>
                  variableDisplayTypes.includes(
                      variable.value?.displayType
                  )
              )
            : [];
    const commit = (items) =>
        setDraft(
            isDocumentAttribute
                ? items[0]?.type === 'Variable'
                    ? [items[0]]
                    : items.length > 0
                    ? [
                          {
                              type: 'DocumentAttribute',
                              value: { values: items },
                          },
                      ]
                    : []
                : collection
                  ? items
                  : items[0] ?? null
        );

    const editor = (
        <Flex direction="column" gap={2} width="100%">
            {selectedItems.map((item, index) => (
                <Flex
                    key={JSON.stringify(item)}
                    align="center"
                    borderWidth="1px"
                    borderColor="gray.200"
                    p={2}
                >
                    <Text flex="1" fontSize="sm">
                        {getTenantReferenceLabel(item)}
                    </Text>
                    {isDocumentAttribute &&
                        item.type !== 'Variable' && (
                        <NativeSelect.Root width="130px" mr={2}>
                            <NativeSelect.Field
                                aria-label="Value constraint"
                                value={
                                    item.options
                                        ?.valueConstraint ||
                                    'Optional'
                                }
                                onChange={(event) => {
                                    const items =
                                        structuredClone(
                                            selectedItems
                                        );
                                    items[index] = {
                                        ...items[index],
                                        options: {
                                            ...items[index]
                                                .options,
                                            valueConstraint:
                                                event.target
                                                    .value,
                                        },
                                    };
                                    commit(items);
                                }}
                            >
                                <option value="Optional">
                                    Optional
                                </option>
                                <option value="Required">
                                    Required
                                </option>
                            </NativeSelect.Field>
                            <NativeSelect.Indicator />
                        </NativeSelect.Root>
                    )}
                    <Button
                        aria-label="Remove imported selection"
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                            commit(
                                selectedItems.filter(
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
            {(collection || selectedItems.length === 0) &&
                !isVariableSelection &&
                availableItems.length > 0 && (
                    <NativeSelect.Root width="100%">
                        <NativeSelect.Field
                            aria-label="Known tenant selection"
                            value=""
                            onChange={(event) => {
                                const item =
                                    availableItems[
                                        Number(event.target.value)
                                    ];
                                if (item) {
                                    commit([
                                        ...selectedItems,
                                        structuredClone(item),
                                    ]);
                                }
                            }}
                        >
                            <option value="">
                                Select an imported tenant item
                            </option>
                            {availableItems.map((item, index) => (
                                <option
                                    key={JSON.stringify(item)}
                                    value={index}
                                >
                                    {getTenantReferenceLabel(item)}
                                </option>
                            ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                    </NativeSelect.Root>
                )}
            {(control.chooserKind === 'form' ||
                isDocumentAttribute) &&
                fieldVariables.length > 0 && (
                    <NativeSelect.Root width="100%">
                        <NativeSelect.Field
                            aria-label="Form variable"
                            value=""
                            onChange={(event) => {
                                const variable = fieldVariables.find(
                                    (candidate) =>
                                        candidate.value.name ===
                                        event.target.value
                                );
                                if (!variable) return;
                                commit([
                                    createChooserReference(
                                        'variable',
                                        variable.value.name,
                                        variable.type
                                    ),
                                ]);
                            }}
                        >
                            <option value="">
                                Select a variable
                            </option>
                            {fieldVariables.map((variable) => (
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
                )}
            {availableItems.length === 0 &&
                selectedItems.length === 0 &&
                fieldVariables.length === 0 && (
                    <Box
                        borderWidth="1px"
                        borderColor="gray.200"
                        p={3}
                    >
                        <Text fontSize="sm" color="gray.600">
                            No matching tenant selections exist in the
                            imported workflow. Import a configured item
                            to make its exact SpringCM reference
                            available here.
                        </Text>
                    </Box>
                )}
            <TenantCatalogSearch
                kind={control.chooserKind}
                onSelect={(reference) =>
                    commit(
                        collection
                            ? [
                                  ...(isDocumentAttributeVariable
                                      || isVariableSelection
                                      ? []
                                      : selectedItems),
                                  reference,
                              ]
                            : [reference]
                    )
                }
            />
        </Flex>
    );

    const title =
        chooserTitles[control.chooserKind] || 'Select Tenant Item';
    return (
        <>
            <Button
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
                size="lg"
                placement="center"
            >
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content>
                            <Dialog.Header>
                                <Dialog.Title>{title}</Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>{editor}</Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    onClick={() => {
                                        onChange(draft);
                                        setOpen(false);
                                    }}
                                >
                                    Apply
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
