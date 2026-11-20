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
    sourceUsesGuid,
} from '../../utils/springCMChooserValue';
import TenantCatalogSearch from './TenantCatalogSearch';
import { FieldAnchor, useFieldPath } from './FieldNavigation';

const sourceLabels = {
    default: 'Default',
    path: 'Use Path',
    variable: 'Use Variable',
    specific: 'Use Specific Item',
    user: 'Specific User',
    contact: 'Contact',
    group: 'Security Group',
    queue: 'User Queue',
    taskGroup: 'Task Group',
    email: 'Email Address',
    phone: 'Phone Number',
    form: 'Specific Form',
};

const modalDetails = {
    document: {
        title: 'Set Document',
        description:
            'Set the document used in this step by setting an absolute path, specifying a variable, or selecting a specific document.',
    },
    folder: {
        title: 'Set Folder',
        description:
            'Set the folder used in this step by setting an absolute path, specifying a variable, or selecting a specific folder.',
    },
    participant: {
        title: 'Select Users',
        description:
            'Select the User(s) used in this step by selecting specific User(s) or specifying a variable.',
    },
    taskGroup: {
        title: 'Select Task Group',
        description:
            'Select a task group or specify a variable.',
    },
    group: {
        title: 'Select Groups',
        description:
            'Select specific groups or specify a variable.',
    },
};

const variableDisplayTypesByChooser = {
    document: new Set([
        'Text',
        'Content',
        'Document',
        'CustomXml',
        'Iterator',
        'IdList',
    ]),
    folder: new Set([
        'Text',
        'Content',
        'Folder',
        'CustomXml',
        'Iterator',
        'IdList',
    ]),
    participant: new Set([
        'Text',
        'Content',
        'Actor',
        'CustomXml',
        'Document',
        'Folder',
    ]),
    taskGroup: new Set(['Text', 'Content', 'CustomXml']),
    group: new Set(['Text', 'Content', 'CustomXml']),
};

const isUnverifiedTenantSelection = (source, control) =>
    source === 'specific' &&
    ['document', 'folder'].includes(control.chooserKind);

export default function SpringCMChooser({
    control,
    value,
    isArray,
    onChange,
}) {
    const field = useFieldPath();
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(() =>
        value === undefined ? undefined : structuredClone(value)
    );
    const { definedVariables } = useWorkflowMetadata();
    const variables = definedVariables || [];
    const allowedDisplayTypes =
        variableDisplayTypesByChooser[control.chooserKind];
    const filteredVariables = allowedDisplayTypes
        ? variables.filter((variable) =>
              allowedDisplayTypes.has(variable.value?.displayType)
          )
        : variables;
    const items = isArray
        ? Array.isArray(draft)
            ? draft
            : []
        : draft === null || draft === undefined
          ? []
          : [draft];
    const commitItems = (nextItems) =>
        setDraft(isArray ? nextItems : nextItems[0] ?? null);
    const hasDefaultSource = control.sources.includes('default');
    const withoutDefault = (nextItems) =>
        hasDefaultSource
            ? nextItems.filter(
                  (item) =>
                      getChooserSource(item, control) !== 'default'
              )
            : nextItems;
    const updateItem = (index, item) =>
        commitItems(
            getChooserSource(item, control) === 'default'
                ? [item]
                : withoutDefault(
                      items.map((currentItem, currentIndex) =>
                          currentIndex === index
                              ? item
                              : currentItem
                      )
                  )
        );

    const details =
        modalDetails[control.chooserKind] || {
            title: 'Set Value',
            description: 'Select the value used in this step.',
        };
    const editor = (
        <Flex direction="column" gap={3} width="100%">
            {items.map((item, index) => {
                const source = getChooserSource(item, control);
                const unverified = source === 'preserved';
                return (
                    <FieldAnchor
                        path={isArray ? String(index) : ''}
                        key={index}
                        borderWidth="1px"
                        borderColor="gray.200"
                        p={3}
                        width="100%"
                    >
                        <Flex align="center" gap={2} mb={2}>
                            <NativeSelect.Root flex="1">
                                <NativeSelect.Field
                                    aria-label="Selection source"
                                    value={source}
                                    disabled={unverified}
                                    onChange={(event) =>
                                        updateItem(
                                            index,
                                            createChooserReference(
                                                event.target.value,
                                                ''
                                            )
                                        )
                                    }
                                >
                                    {unverified && (
                                        <option value="preserved">
                                            Existing SpringCM selection
                                        </option>
                                    )}
                                    {control.sources.map((option) => (
                                        <option
                                            key={option}
                                            value={option}
                                            disabled={isUnverifiedTenantSelection(
                                                option,
                                                control
                                            )}
                                        >
                                            {sourceLabels[option] || option}
                                        </option>
                                    ))}
                                </NativeSelect.Field>
                                <NativeSelect.Indicator />
                            </NativeSelect.Root>
                            <Button
                                aria-label="Remove selection"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                    commitItems(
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
                        {unverified ? (
                            <Text fontSize="sm" color="gray.600">
                                This imported selection is preserved. Its
                                tenant-backed editor is unavailable.
                            </Text>
                        ) : source === 'variable' ? (
                            <FieldAnchor path="value.value" width="100%">
                            <NativeSelect.Root width="100%">
                                <NativeSelect.Field
                                    aria-label="Workflow variable"
                                    value={readChooserValue(item)}
                                    onChange={(event) => {
                                        const variable =
                                            filteredVariables.find(
                                                (candidate) =>
                                                    candidate.value.name ===
                                                    event.target.value
                                            );
                                        updateItem(
                                            index,
                                            createChooserReference(
                                                'variable',
                                                event.target.value,
                                                variable?.type || 'String'
                                            )
                                        );
                                    }}
                                >
                                    <option value="" />
                                    {readChooserValue(item) && !filteredVariables.some(variable => variable.value.name === readChooserValue(item)) && (
                                        <option value={readChooserValue(item)}>{readChooserValue(item)}</option>
                                    )}
                                    {filteredVariables.map((variable) => (
                                        <option
                                            key={variable.value.name}
                                            value={variable.value.name}
                                        >
                                            {variable.value.name} (
                                            {variable.type})
                                        </option>
                                    ))}
                                </NativeSelect.Field>
                                <NativeSelect.Indicator />
                            </NativeSelect.Root>
                            </FieldAnchor>
                        ) : source === 'default' ? (
                            <Text fontSize="sm" color="gray.600">
                                Use the workflow&apos;s default
                                participant.
                            </Text>
                        ) : (
                            <FieldAnchor path={typeof item?.value === 'object' ? 'value.value' : 'value'} width="100%">
                            <Input
                                aria-label={sourceLabels[source] || source}
                                placeholder={
                                    source === 'path'
                                        ? 'SpringCM path'
                                        : sourceUsesGuid(source)
                                          ? 'SpringCM identifier'
                                          : 'Value'
                                }
                                value={readChooserValue(item)}
                                onChange={(event) =>
                                    updateItem(
                                        index,
                                        createChooserReference(
                                            source,
                                            event.target.value
                                        )
                                    )
                                }
                            />
                            </FieldAnchor>
                        )}
                    </FieldAnchor>
                );
            })}
            {(isArray || items.length === 0) && (
                <Button
                    width="100%"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                        commitItems([
                            ...withoutDefault(items),
                            createChooserReference(
                                control.sources.find(
                                    (source) => source !== 'default'
                                ) || control.sources[0],
                                ''
                            ),
                        ])
                    }
                >
                    <FiPlus />
                    Add Selection
                </Button>
            )}
            {[
                'document',
                'folder',
                'participant',
                'taskGroup',
                'group',
            ].includes(
                control.chooserKind
            ) && (
                <TenantCatalogSearch
                    kind={control.chooserKind}
                    allowedReferenceTypes={
                        control.chooserKind === 'participant'
                            ? [
                                  control.sources.includes('user') &&
                                      'User',
                                  control.sources.includes('contact') &&
                                      'Contact',
                                  control.sources.includes('group') &&
                                      'Group',
                              ].filter(Boolean)
                            : undefined
                    }
                    onSelect={(reference) =>
                        commitItems(
                            isArray
                                ? [
                                      ...withoutDefault(items),
                                      reference,
                                  ]
                                : [reference]
                        )
                    }
                />
            )}
        </Flex>
    );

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
                {details.title}
            </Button>
            <Dialog.Root
                open={open}
                onOpenChange={({ open: nextOpen }) =>
                    setOpen(nextOpen)
                }
                size="lg"
                placement="center"
                scrollBehavior="inside"
            >
                <Portal>
                    <Dialog.Backdrop />
                    <Dialog.Positioner>
                        <Dialog.Content data-field-owner={field.owner} data-field-path={field.path} data-field-dialog={field.path} tabIndex={-1}>
                            <Dialog.Header>
                                <Dialog.Title>{details.title}</Dialog.Title>
                            </Dialog.Header>
                            <Dialog.Body>
                                <Text mb={4}>{details.description}</Text>
                                {editor}
                            </Dialog.Body>
                            <Dialog.Footer>
                                <Button
                                    onClick={() => {
                                        onChange(draft);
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
