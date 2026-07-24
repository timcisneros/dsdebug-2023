import { useState, useEffect, useRef, memo, useCallback } from 'react';
import {
    Accordion,
    Box,
    Menu,
    Input,
    Flex,
    IconButton,
    Button,
    Checkbox,
    Field,
    NativeSelect,
    Portal,
    Text,
} from '@chakra-ui/react';
import { FiSettings } from 'react-icons/fi';
import {
    createDefinedVariableForType,
    varDataMapping,
    variableTypeOptions,
} from './varData';
import {
    useWorkflowActions,
    useWorkflowMetadata,
} from '../../../contexts/NodeContext';
import { toaster } from '../../ui/toaster';
import {
    flattenVariableSelections,
    getVariableSerializedType,
} from '../../../utils/variableSchema';
import VariableSchemaEditor from './VariableSchemaEditor';

const TreeItem = memo(
    ({
        label,
        childNodes,
        icon,
        optionsMenu,
        onDelete,
        onEdit,
        onRename,
        deletable,
        isEditing,
        setIsEditing,
        newName,
        setNewName,
        inputRef,
    }) => {
        // Check if the node has children
        const hasChildren = childNodes && childNodes.length > 0;
        return (
            <Accordion.Item
                value={label}
                _active={{ backgroundColor: '#ffffff0a' }}
                border="none"
            >
                <Flex alignItems="center" position="relative">
                    <Accordion.ItemTrigger
                        width="100%"
                        minHeight="36px"
                        px={2}
                        py={1.5}
                        paddingEnd={deletable ? 10 : 2}
                        gap={2}
                    >
                        <Accordion.ItemIndicator />
                        <Box>{icon}</Box>
                        {isEditing ? (
                            <Input
                                height="max-content"
                                ref={inputRef}
                                ml={1}
                                mr={3}
                                spellCheck="false"
                                variant="flushed"
                                value={newName}
                                onChange={(e) => setNewName(e.target.value)}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        const renamed = onRename?.(
                                            label,
                                            newName
                                        );
                                        if (renamed !== false) {
                                            setIsEditing?.(false);
                                        }
                                    }
                                }}
                            />
                        ) : (
                            <Box
                                pl={1}
                                whiteSpace="nowrap"
                                overflow="hidden"
                                textOverflow="ellipsis"
                            >
                                {label}
                            </Box>
                        )}
                    </Accordion.ItemTrigger>
                    {deletable && (
                        <Menu.Root>
                            <Menu.Trigger asChild>
                                <IconButton
                                    position="absolute"
                                    right="0"
                                    size="xs"
                                    mx={2}
                                    cursor="pointer"
                                    variant="ghost"
                                    color="gray.400"
                                    background="transparent"
                                    _hover={{ color: 'gray.600', background: 'gray.100' }}
                                    aria-label={`Options for ${label}`}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <FiSettings />
                                </IconButton>
                            </Menu.Trigger>
                            <Portal>
                                <Menu.Positioner>
                                    <Menu.Content>
                                        <Menu.Item
                                            value="edit"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onEdit?.();
                                            }}
                                        >
                                            Edit
                                        </Menu.Item>
                                        <Menu.Item
                                            value="delete"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onDelete?.(label);
                                            }}
                                        >
                                            Delete
                                        </Menu.Item>
                                        <Menu.Item
                                            value="rename"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setIsEditing?.(!isEditing);
                                                if (!isEditing) setNewName?.(label);
                                            }}
                                        >
                                            Rename
                                        </Menu.Item>
                                    </Menu.Content>
                                </Menu.Positioner>
                            </Portal>
                        </Menu.Root>
                    )}
                </Flex>
                <Accordion.ItemContent>
                    <Accordion.ItemBody pl={3} pr={0} pb={1} width="100%">
                        {hasChildren && (
                            <Accordion.Root multiple width="100%">
                                {childNodes.map((child) => (
                                    <TreeItem
                                        key={`child-${child.name}`}
                                        label={child.name}
                                        childNodes={child.nodes}
                                        optionsMenu={optionsMenu}
                                        onDelete={onDelete}
                                        deletable={child.deletable}
                                    />
                                ))}
                            </Accordion.Root>
                        )}
                    </Accordion.ItemBody>
                </Accordion.ItemContent>
            </Accordion.Item>
        );
    }
);

TreeItem.displayName = 'TreeItem';

const CollapsibleTree = ({ definedVariable }) => {
    const [isEditing, setIsEditing] = useState(false);
    const [isEditingDetails, setIsEditingDetails] =
        useState(false);
    const [newName, setNewName] = useState('');
    const [description, setDescription] = useState(
        definedVariable.value.description ?? ''
    );
    const [variableType, setVariableType] = useState(
        definedVariable.value.displayType
    );
    const [isSecret, setIsSecret] = useState(
        definedVariable.value.isSecret === true
    );
    const [schema, setSchema] = useState(() =>
        structuredClone(definedVariable.value.schema || {})
    );
    const [iteratorPath, setIteratorPath] = useState(
        definedVariable.value.path || ''
    );
    const [isIncomingContent, setIsIncomingContent] = useState(
        definedVariable.value.isContent === true
    );
    const inputRef = useRef(null); // Create a ref for the Input element
    const {
        deleteDefinedVariable,
        renameDefinedVariable,
        updateDefinedVariable,
    } = useWorkflowActions();
    const { definedVariables } = useWorkflowMetadata();

    const icon = varDataMapping[definedVariable.value.displayType].icon;

    useEffect(() => {
        const handleDocumentClick = (e) => {
            // Check if the click target is outside the input element
            if (inputRef.current && !inputRef.current.contains(e.target)) {
                setIsEditing(false);
            }
        };

        // Add event listener to the mousedown event on the document
        document.addEventListener('mousedown', handleDocumentClick);

        // Clean up the event listener when the component is unmounted
        return () => {
            document.removeEventListener('mousedown', handleDocumentClick);
        };
    }, []);

    // useEffect to focus the Input when isEditing is set to true
    useEffect(() => {
        if (isEditing) {
            //Optional added to current to prevent crash for XML var types
            inputRef.current?.focus();
        }
    }, [isEditing]);

    const beginEditingDetails = useCallback(() => {
        setDescription(definedVariable.value.description ?? '');
        setVariableType(definedVariable.value.displayType);
        setIsSecret(definedVariable.value.isSecret === true);
        setSchema(
            structuredClone(definedVariable.value.schema || {})
        );
        setIteratorPath(definedVariable.value.path || '');
        setIsIncomingContent(
            definedVariable.value.isContent === true
        );
        setIsEditingDetails(true);
    }, [definedVariable]);

    // Function to handle variable deletion
    const handleDeleteVariable = useCallback(
        (variableName) => {
            const result = deleteDefinedVariable(variableName);
            if (!result.ok) {
                const referenceDetails = result.references?.length
                    ? ` Used by: ${result.references
                          .slice(0, 3)
                          .map(
                              ({ name, id, path }) =>
                                  `${name || id} at ${path}`
                          )
                          .join(', ')}${
                          result.references.length > 3
                              ? `, and ${result.references.length - 3} more`
                              : ''
                      }.`
                    : '';
                toaster.create({
                    title: result.references?.length
                        ? 'Variable is still in use'
                        : 'Unable to delete variable',
                    description: `${result.error}${referenceDetails}`,
                    type: 'warning',
                    duration: 7000,
                    closable: true,
                });
            }
        },
        [deleteDefinedVariable]
    );

    const handleRenameVariable = useCallback(
        (oldName, newName) => {
            const result = renameDefinedVariable(oldName, newName);
            if (!result.ok) {
                toaster.create({
                    title: 'Unable to rename variable',
                    description: result.error,
                    type: 'error',
                    duration: 5000,
                    closable: true,
                });
            }
            return result.ok;
        },
        [renameDefinedVariable]
    );

    const handleSaveDetails = useCallback(() => {
        const currentType = definedVariable.value.displayType;
        let nextVariable =
            variableType === currentType
                ? {
                      ...definedVariable,
                      value: {
                          ...definedVariable.value,
                          description,
                          isSecret:
                              variableType === 'Text' &&
                              isSecret === true,
                      },
                  }
                : createDefinedVariableForType(variableType, {
                      name: definedVariable.value.name,
                      description,
                      isSecret,
                  });
        if (!nextVariable) {
            toaster.create({
                title: 'Unable to edit variable',
                description: 'Unsupported variable type.',
                type: 'error',
                duration: 5000,
                closable: true,
            });
            return;
        }
        nextVariable = {
            ...nextVariable,
            type: getVariableSerializedType(variableType),
            value: {
                ...nextVariable.value,
                ...(variableType === 'Iterator'
                    ? { path: iteratorPath }
                    : {}),
                ...([
                    'Document',
                    'Folder',
                    'CustomXml',
                ].includes(variableType)
                    ? { schema: structuredClone(schema) }
                    : {}),
            },
        };
        if (
            ['Document', 'Folder', 'CustomXml'].includes(
                variableType
            )
        ) {
            nextVariable = {
                ...nextVariable,
                value: {
                    ...nextVariable.value,
                    ...(isIncomingContent
                        ? {
                              name: 'Params',
                              displayName: 'Params',
                              isContent: true,
                              sortable: false,
                              editable: true,
                              editableValue: true,
                          }
                        : {
                              isContent: false,
                              sortable: true,
                              editableValue: true,
                          }),
                },
            };
        }
        const result = updateDefinedVariable(
            definedVariable.value.name,
            nextVariable
        );
        if (!result.ok) {
            toaster.create({
                title: 'Unable to edit variable',
                description: result.error,
                type: 'error',
                duration: 5000,
                closable: true,
            });
            return;
        }
        setIsEditingDetails(false);
    }, [
        definedVariable,
        description,
        isSecret,
        isIncomingContent,
        iteratorPath,
        schema,
        updateDefinedVariable,
        variableType,
    ]);

    const incomingContentUsedElsewhere = (
        definedVariables || []
    ).some(
        (variable) =>
            variable.value.name !== definedVariable.value.name &&
            variable.value.isContent === true
    );
    const iteratorSelections = flattenVariableSelections(
        (definedVariables || []).filter((variable) =>
            [
                'Document',
                'Folder',
                'CustomXml',
                'IdList',
            ].includes(variable.value.displayType)
        ),
        { includeRoots: false, schemaOnly: true }
    );

    const treeItemComponent = (
        <TreeItem
            key={`parent-${definedVariable.value.name}`}
            label={definedVariable.value.name}
            childNodes={definedVariable.value.schema.nodes}
            icon={icon}
            onDelete={handleDeleteVariable}
            onEdit={beginEditingDetails}
            onRename={handleRenameVariable}
            deletable={definedVariable.value.deletable}
            isEditing={isEditing}
            setIsEditing={setIsEditing}
            newName={newName}
            setNewName={setNewName}
            inputRef={inputRef}
        />
    );

    return (
        <>
            <Accordion.Root multiple>
                {Object.keys(definedVariable.value.schema).length !== 0 ? (
                    <Box background="#fff" my={2}>
                        {treeItemComponent}
                    </Box>
                ) : (
                    <Accordion.Item
                        value={definedVariable.value.name}
                        cursor="pointer"
                        border="none"
                        background="#fff"
                        my={2}
                        width="100%"
                    >
                        <Flex alignItems="center" position="relative">
                            <Accordion.ItemTrigger
                                width="100%"
                                minHeight="36px"
                                px={2}
                                py={1.5}
                                paddingEnd={
                                    definedVariable.value.deletable ? 10 : 2
                                }
                                gap={2}
                            >
                                <Box>{icon}</Box>
                                {isEditing ? (
                                    <Input
                                        height="max-content"
                                        ref={inputRef}
                                        ml={1}
                                        mr={3}
                                        spellCheck="false"
                                        variant="flushed"
                                        value={newName}
                                        onChange={(e) =>
                                            setNewName(e.target.value)
                                        }
                                        onClick={(e) => {
                                            e.stopPropagation();
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                const renamed =
                                                    handleRenameVariable(
                                                    definedVariable.value.name,
                                                    newName
                                                );
                                                if (renamed) {
                                                    setIsEditing(false);
                                                }
                                            }
                                        }}
                                    />
                                ) : (
                                    <Box
                                        pl={1}
                                        whiteSpace="nowrap"
                                        overflow="hidden"
                                        textOverflow="ellipsis"
                                    >
                                        {definedVariable.value.displayName}
                                    </Box>
                                )}
                            </Accordion.ItemTrigger>
                            {definedVariable.value.deletable && (
                                <Menu.Root>
                                    <Menu.Trigger asChild>
                                        <IconButton
                                            position="absolute"
                                            right="0"
                                            mx={2}
                                            size="xs"
                                            variant="ghost"
                                            color="gray.400"
                                            background="transparent"
                                            _hover={{ color: 'gray.600', background: 'gray.100' }}
                                            aria-label={`Options for ${definedVariable.value.name}`}
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <FiSettings />
                                        </IconButton>
                                    </Menu.Trigger>
                                    <Portal>
                                        <Menu.Positioner>
                                            <Menu.Content>
                                                <Menu.Item
                                                    value="edit"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        beginEditingDetails();
                                                    }}
                                                >
                                                    Edit
                                                </Menu.Item>
                                                <Menu.Item
                                                    value="delete"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleDeleteVariable(
                                                            definedVariable.value.name
                                                        );
                                                    }}
                                                >
                                                    Delete
                                                </Menu.Item>
                                                <Menu.Item
                                                    value="rename"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setIsEditing(!isEditing);
                                                        if (!isEditing) {
                                                            setNewName(
                                                                definedVariable.value.name
                                                            );
                                                        }
                                                    }}
                                                >
                                                    Rename
                                                </Menu.Item>
                                            </Menu.Content>
                                        </Menu.Positioner>
                                    </Portal>
                                </Menu.Root>
                            )}
                        </Flex>
                    </Accordion.Item>
                )}
            </Accordion.Root>
            {isEditingDetails && (
                <Box
                    bg="white"
                    borderTopWidth="1px"
                    borderColor="gray.100"
                    px={3}
                    py={3}
                >
                    <Field.Root mb={3}>
                        <Field.Label>Description</Field.Label>
                        <Input
                            value={description}
                            onChange={(event) =>
                                setDescription(event.target.value)
                            }
                            placeholder="Describe this variable (optional)"
                        />
                    </Field.Root>
                    <Field.Root mb={3}>
                        <Field.Label>Type</Field.Label>
                        <NativeSelect.Root width="100%">
                            <NativeSelect.Field
                                value={variableType}
                                onChange={(event) => {
                                    const nextType =
                                        event.target.value;
                                    setVariableType(nextType);
                                    if (nextType !== 'Text') {
                                        setIsSecret(false);
                                    }
                                }}
                            >
                                {variableTypeOptions.map(
                                    ([type, label]) => (
                                        <option
                                            key={type}
                                            value={type}
                                        >
                                            {label}
                                        </option>
                                    )
                                )}
                            </NativeSelect.Field>
                            <NativeSelect.Indicator />
                        </NativeSelect.Root>
                    </Field.Root>
                    <Checkbox.Root
                        checked={isSecret}
                        disabled={variableType !== 'Text'}
                        onCheckedChange={({ checked }) =>
                            setIsSecret(checked === true)
                        }
                        mb={3}
                    >
                        <Checkbox.HiddenInput />
                        <Checkbox.Control />
                        <Checkbox.Label>
                            Do not display variable value
                        </Checkbox.Label>
                    </Checkbox.Root>
                    {[
                        'Document',
                        'Folder',
                        'CustomXml',
                    ].includes(variableType) && (
                        <Checkbox.Root
                            checked={isIncomingContent}
                            disabled={
                                !isIncomingContent &&
                                incomingContentUsedElsewhere
                            }
                            onCheckedChange={({ checked }) =>
                                setIsIncomingContent(
                                    checked === true
                                )
                            }
                            mb={3}
                        >
                            <Checkbox.HiddenInput />
                            <Checkbox.Control />
                            <Checkbox.Label>
                                Incoming content
                            </Checkbox.Label>
                        </Checkbox.Root>
                    )}
                    {variableType === 'Iterator' && (
                        <Field.Root mb={3}>
                            <Field.Label>
                                Source schema path
                            </Field.Label>
                            <NativeSelect.Root width="100%">
                                <NativeSelect.Field
                                    value={iteratorPath}
                                    onChange={(event) =>
                                        setIteratorPath(
                                            event.target.value
                                        )
                                    }
                                >
                                    <option value="" />
                                    {iteratorSelections.map(
                                        (selection) => (
                                            <option
                                                key={
                                                    selection.value
                                                }
                                                value={
                                                    selection.value
                                                }
                                            >
                                                {selection.label}
                                            </option>
                                        )
                                    )}
                                </NativeSelect.Field>
                                <NativeSelect.Indicator />
                            </NativeSelect.Root>
                        </Field.Root>
                    )}
                    {[
                        'Document',
                        'Folder',
                        'CustomXml',
                    ].includes(variableType) && (
                        <Box mb={3}>
                            <VariableSchemaEditor
                                schema={schema}
                                displayType={variableType}
                                onSave={setSchema}
                            />
                        </Box>
                    )}
                    {variableType !==
                        definedVariable.value.displayType && (
                        <Text color="orange.600" fontSize="xs" mb={3}>
                            Changing type replaces this variable&apos;s
                            type-specific schema.
                        </Text>
                    )}
                    <Flex gap={2}>
                        <Button
                            size="sm"
                            colorPalette="blue"
                            onClick={handleSaveDetails}
                        >
                            Save
                        </Button>
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                                setIsEditingDetails(false)
                            }
                        >
                            Cancel
                        </Button>
                    </Flex>
                </Box>
            )}
        </>
    );
};

export default memo(CollapsibleTree);
