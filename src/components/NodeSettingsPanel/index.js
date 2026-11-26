import {
    useCallback,
    useEffect,
    useId,
    useImperativeHandle,
    useMemo,
    useRef,
    useState,
    memo,
} from 'react';
import {
    Input,
    VStack,
    Field,
    Checkbox,
    NativeSelect,
    Box,
    Heading,
    RadioGroup,
    Textarea,
    Text,
    Flex,
    IconButton,
    Badge,
} from '@chakra-ui/react';
import { FiChevronRight, FiEye, FiEyeOff } from 'react-icons/fi';
import {
    usePanelVisibility,
    useWorkflowActions,
} from '../../contexts/NodeContext';
import CustomCheckbox from './CustomInputs/CustomCheckbox';
import { JsonView, allExpanded, defaultStyles } from 'react-json-view-lite';
import 'react-json-view-lite/dist/index.css';
import StructuredField from './StructuredField';
import SpringCMChooser from './SpringCMChooser';
import OutputVariableControl from './OutputVariableControl';
import ExistingVariableControl from './ExistingVariableControl';
import { knownClmVariableTypes } from '../../utils/clmVariableTypes';
import ESignatureRecipientsControl from './ESignatureRecipientsControl';
import ESignatureDocumentsControl from './ESignatureDocumentsControl';
import ChildWorkflowControl from './ChildWorkflowControl';
import { OpenChildWorkflow } from '../WorkflowRelationshipControls';
import TenantReferenceControl from './TenantReferenceControl';
import ImportedJsonControl from './ImportedJsonControl';
import ExpressionBuilder from './ExpressionBuilder';
import WebServiceDetailsControl from './WebServiceDetailsControl';
import RichTextControl from './RichTextControl';
import { FieldNavigationContext, clearTraceField, revealTraceField } from './FieldNavigation';
import { formatTraceLocation } from '../../utils/traceLocation';
import {
    getDisplayName,
    getNodeValidationErrors,
    getPathParts,
    getValueAtPath,
    getVisibleFieldConfigs,
    groupVisibleFields,
    hydrateSelectedNodeFields,
} from './fieldPresentation';
import { applyDraftValues } from '../../utils/nodeDraft';
import {
    coerceFieldInputValue,
    createFieldDraft,
    getSerializedField,
    replaceSerializedField,
    synchronizeConditionalFields,
    updateConfiguredField,
} from '../../utils/fieldConfiguration';
import {
    hasFieldValue,
} from '../../utils/fieldValidation';

const withValidationState = (
    node,
    { preserveMissingErrorState = false } = {}
) => {
    if (!node?.data) return node;
    if (
        preserveMissingErrorState &&
        !Object.hasOwn(node.data, 'errorState')
    ) {
        return node;
    }
    const hasMissingRequiredField = getNodeValidationErrors(node).length > 0;
    if (node.data.errorState === hasMissingRequiredField) return node;

    return {
        ...node,
        data: {
            ...node.data,
            errorState: hasMissingRequiredField,
        },
    };
};

const applyNodeDraftValues = (node, draftValues) =>
    draftValues.size === 0
        ? node
        : withValidationState(
              applyDraftValues(node, draftValues, getPathParts)
          );

const SettingsCheckbox = ({ checked, onCheckedChange, children }) => (
    <Checkbox.Root
        checked={checked}
        onCheckedChange={({ checked: nextChecked }) =>
            onCheckedChange(nextChecked === true)
        }
    >
        <Checkbox.HiddenInput />
        <Checkbox.Control />
        <Checkbox.Label>{children}</Checkbox.Label>
    </Checkbox.Root>
);

const SettingsField = memo(function SettingsField({
    field,
    fieldOwner,
    inputValue,
    editedNode,
    currentActivityName,
    displayPaths,
    displayIsArray,
    handleInputChange,
    handleInputBlur,
    handleStructuredNodeUpdate,
    getNestedValue,
}) {
    const isError =
        field.config?.required && !hasFieldValue(field, inputValue);
    const serializedField = getSerializedField(editedNode, field);
    const userInput = (currentActivityName === 'ResourceVariableActivity' && field.path === 'data.to.value') ||
        (currentActivityName === 'FindUserActivity' && ['data.searchField.value', 'data.searchValue.value'].includes(field.path));
    const directUserVariable = userInput && serializedField?.type === 'Variable' &&
        typeof inputValue?.value === 'string' && typeof inputValue?.type === 'string';
    const directResourceText = currentActivityName === 'ResourceVariableActivity' && field.path === 'data.to.value' &&
        serializedField?.type === 'String' && typeof inputValue === 'string';
    const isExpression =
        serializedField?.type === 'Expression' ||
        (inputValue &&
            typeof inputValue === 'object' &&
            typeof inputValue.code === 'string');
    const supportsExpression =
        (field.config.control?.expression || isExpression) &&
        field.config.schemaType !== 'Expression';
    const saveExpression = (expression) =>
        handleStructuredNodeUpdate(
            replaceSerializedField(
                editedNode,
                field,
                'Expression',
                expression
            )
        );
    const clearExpression = () => {
        if (!isExpression) return;
        handleStructuredNodeUpdate(
            replaceSerializedField(
                editedNode,
                field,
                field.config.schemaType,
                field.config.type === 'Bool' ? false : ''
            )
        );
    };
    const expressionBuilder = supportsExpression ? (
        <ExpressionBuilder
            label={
                field.config.displayName ||
                getDisplayName(field.path, currentActivityName)
            }
            value={
                isExpression
                    ? serializedField
                    : undefined
            }
            onSave={saveExpression}
            onClear={clearExpression}
        />
    ) : null;

    return (
        <FieldNavigationContext.Provider value={{ owner: fieldOwner, path: field.path }}>
        <Field.Root
            data-field-owner={fieldOwner}
            data-field-path={field.path}
            data-field-root="true"
            tabIndex={-1}
            required={field.config.required}
            invalid={isError}
            width="100%"
            onBlur={handleInputBlur}
        >
            {displayPaths && (
                <Text color="blue.400" mb={2}>
                    {field.path}
                </Text>
            )}
            {displayIsArray && field.config.isArray && (
                <Badge color="blue.400" mb={2}>
                    isArray
                </Badge>
            )}
            {field.config.displayName !== null &&
                field.config.type !== 'Bool' && (
                    <Flex align="center" width="100%">
                        <Field.Label flex="1">
                            {field.config.displayName ||
                                getDisplayName(
                                    field.path,
                                    currentActivityName
                                )}
                            {field.config.required && (
                                <Field.RequiredIndicator />
                            )}
                        </Field.Label>
                        {expressionBuilder}
                    </Flex>
                )}
            {field.config.type === 'Bool' && supportsExpression && (
                <Flex justify="flex-end" width="100%">
                    {expressionBuilder}
                </Flex>
            )}
            {field.config.evidence?.source === 'imported-workflow' && (
                <Badge colorPalette="purple" alignSelf="flex-start">
                    Imported field
                </Badge>
            )}
            {isExpression ? (
                <Box
                    width="100%"
                    borderWidth="1px"
                    borderColor="gray.200"
                    p={3}
                    whiteSpace="pre-wrap"
                    fontFamily="mono"
                    fontSize="sm"
                >
                    {inputValue.code || 'Empty expression'}
                </Box>
            ) : directUserVariable ? (
                <ExistingVariableControl
                    control={{ variableTypes: [...knownClmVariableTypes] }}
                    value={inputValue}
                    onChange={(nextValue) => handleStructuredNodeUpdate(updateConfiguredField(editedNode, field, nextValue))}
                />
            ) : directResourceText ? (
                <Input
                    aria-label={field.config.displayName || 'User'}
                    value={inputValue}
                    onChange={(event) => handleStructuredNodeUpdate(updateConfiguredField(editedNode, field, event.target.value))}
                />
            ) : field.config.type === 'ReadOnly' ? (
                <Textarea
                    readOnly
                    value={typeof inputValue === 'string' ? inputValue : JSON.stringify(inputValue, null, 2) ?? ''}
                />
            ) : field.config.type === 'Bool' ? (
                <CustomCheckbox
                    editedNode={editedNode}
                    handleInputChange={handleInputChange}
                    getNestedValue={getNestedValue}
                    field={field}
                    getDisplayName={getDisplayName}
                    currentActivityName={currentActivityName}
                    inputValue={inputValue}
                    wrapperType={
                        getSerializedField(editedNode, field)?.type
                    }
                />
            ) : field.config.type === 'Choice' ? (
                <NativeSelect.Root width="100%">
                    <NativeSelect.Field
                        value={inputValue}
                        onChange={(event) =>
                            handleInputChange(
                                field.path,
                                event.target.value,
                                field.config.schemaType
                            )
                        }
                    >
                        {field.config.choices.map((choice) => (
                            <option key={choice.value} value={choice.value}>
                                {choice.displayName}
                            </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                </NativeSelect.Root>
            ) : field.config.type === 'Radio' ? (
                <RadioGroup.Root
                    value={String(inputValue)}
                    onValueChange={({ value }) => {
                        const choice = field.config.choices.find(
                            (item) => String(item.value) === value
                        );
                        handleInputChange(
                            field.path,
                            choice?.value ?? value,
                            field.config.schemaType
                        );
                    }}
                >
                    <VStack align="start" gap={2}>
                        {field.config.choices.map((choice) => (
                            <RadioGroup.Item
                                key={choice.value}
                                value={String(choice.value)}
                            >
                                <RadioGroup.ItemHiddenInput />
                                <RadioGroup.ItemIndicator />
                                <RadioGroup.ItemText>
                                    {choice.displayName}
                                </RadioGroup.ItemText>
                            </RadioGroup.Item>
                        ))}
                    </VStack>
                </RadioGroup.Root>
            ) : field.config.type === 'Textarea' ? (
                <Textarea
                    placeholder={field.config.placeholder || ''}
                    onChange={(event) =>
                        handleInputChange(
                            field.path,
                            event.target.value,
                            field.config.schemaType
                        )
                    }
                    value={
                        field.config.type === 'Color'
                            ? inputValue || '#757575'
                            : inputValue ?? ''
                    }
                    size="md"
                />
            ) : field.config.type === 'RichText' ? (
                <RichTextControl
                    value={inputValue || ''}
                    placeholder={field.config.placeholder || ''}
                    onChange={(nextValue) =>
                        handleInputChange(
                            field.path,
                            nextValue,
                            field.config.schemaType
                        )
                    }
                />
            ) : field.config.control?.kind === 'outputVariable' ? (
                <OutputVariableControl
                    control={field.config.control}
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : field.config.control?.kind === 'existingVariable' ? (
                <ExistingVariableControl
                    control={field.config.control}
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : field.config.control?.kind ===
              'esignatureRecipients' ? (
                <ESignatureRecipientsControl
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : field.config.control?.kind ===
              'esignatureDocuments' ? (
                <ESignatureDocumentsControl
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : field.config.control?.kind === 'childWorkflow' ? (
                <>
                    <ChildWorkflowControl
                        value={inputValue}
                        onChange={(nextValue) =>
                            handleStructuredNodeUpdate(
                                updateConfiguredField(
                                    editedNode,
                                    field,
                                    nextValue
                                )
                            )
                        }
                    />
                    <OpenChildWorkflow stepId={editedNode.id} />
                </>
            ) : field.config.control?.kind === 'tenantCatalog' ? (
                <TenantReferenceControl
                    control={field.config.control}
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : field.config.control?.kind === 'webServiceDetails' ? (
                <WebServiceDetailsControl
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : field.config.control?.kind === 'chooser' &&
              field.config.control.implemented ? (
                <SpringCMChooser
                    control={field.config.control}
                    value={inputValue}
                    isArray={
                        field.config.serialization.cardinality ===
                        'many'
                    }
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : field.config.control?.kind === 'chooser' ? (
                <Box
                    width="100%"
                    borderWidth="1px"
                    borderColor="gray.200"
                    p={3}
                >
                    <Text fontSize="sm" color="gray.600">
                        This SpringCM selection requires tenant data.
                        Existing imported configuration is preserved.
                    </Text>
                </Box>
            ) : field.config.type === 'Structured' ? (
                <StructuredField
                    kind={field.config.kind}
                    options={{
                        ...(field.config.timerOptions || {}),
                        enableStepCancellation:
                            editedNode.data?.enableStepCancellation
                                ?.value === true,
                    }}
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(editedNode, field, nextValue)
                        )
                    }
                />
            ) : field.config.type === 'ImportedJson' ? (
                <ImportedJsonControl
                    value={inputValue}
                    onChange={(nextValue) =>
                        handleStructuredNodeUpdate(
                            updateConfiguredField(
                                editedNode,
                                field,
                                nextValue
                            )
                        )
                    }
                />
            ) : (
                <Input
                    type={
                        {
                            Color: 'color',
                            Date: 'date',
                            Time: 'time',
                            Number: 'number',
                            Url: 'url',
                        }[field.config.type] || 'text'
                    }
                    placeholder={field.config.placeholder || ''}
                    onChange={(event) =>
                        handleInputChange(
                            field.path,
                            coerceFieldInputValue(
                                event.target.value,
                                field.config,
                                inputValue
                            ),
                            field.config.schemaType
                        )
                    }
                    value={inputValue ?? ''}
                    size="md"
                />
            )}
            {isError && (
                <Field.ErrorText>This field is required.</Field.ErrorText>
            )}
        </Field.Root>
        </FieldNavigationContext.Provider>
    );
}, (previousProps, nextProps) => {
    const fieldType = nextProps.field.config.type;
    const needsCompleteNode = fieldType === 'Bool' || fieldType === 'Variable';

    return (
        previousProps.field === nextProps.field &&
        previousProps.fieldOwner === nextProps.fieldOwner &&
        previousProps.inputValue === nextProps.inputValue &&
        previousProps.currentActivityName === nextProps.currentActivityName &&
        previousProps.displayPaths === nextProps.displayPaths &&
        previousProps.displayIsArray === nextProps.displayIsArray &&
        previousProps.handleInputChange === nextProps.handleInputChange &&
        previousProps.handleInputBlur === nextProps.handleInputBlur &&
        previousProps.handleStructuredNodeUpdate ===
            nextProps.handleStructuredNodeUpdate &&
        previousProps.getNestedValue === nextProps.getNestedValue &&
        (!needsCompleteNode ||
            previousProps.editedNode === nextProps.editedNode)
    );
});

const DeepFieldExplorer = ({ selectedNode, ref }) => {
    const { handleUpdateNode } = useWorkflowActions();
    const { isVisible, handleToggleVisibility } = usePanelVisibility();
    const fieldOwner = useId();
    const additionalFieldsRef = useRef(null);
    const [fieldNavigation, setFieldNavigation] = useState(null);
    const handledFieldNavigation = useRef(null);
    useImperativeHandle(ref, () => ({
        revealField: (reference) => {
            clearTraceField(fieldOwner);
            setFieldNavigation(reference ? { ...reference } : null);
        },
    }), [fieldOwner]);
    const synchronizedNode = useMemo(() => {
        const hydratedNode =
            hydrateSelectedNodeFields(selectedNode);
        return withValidationState(hydratedNode, {
                preserveMissingErrorState: true,
            });
    }, [selectedNode]);
    const [draftValues, setDraftValues] = useState(() => new Map());
    const editedNode = useMemo(
        () => applyNodeDraftValues(synchronizedNode, draftValues),
        [draftValues, synchronizedNode]
    );
    const synchronizedNodeRef = useRef(synchronizedNode);
    const pendingDraftValuesRef = useRef(null);
    const persistenceTimerRef = useRef(null);
    const [displayHiddenFields, setDisplayHiddenFields] = useState(false);
    const [displayJson, setDisplayJson] = useState(false);
    const [displayIndex, setDisplayIndex] = useState(false);
    const [displayPaths, setDisplayPaths] = useState(false);
    const [displayIsArray, setDisplayIsArray] = useState(false);

    useEffect(() => {
        synchronizedNodeRef.current = synchronizedNode;
    }, [synchronizedNode]);

    // Hydrated defaults belong to the editor draft. Opening settings (including
    // navigation from a trace) must not modify the export or create undo history.
    // The persistence handlers below commit them only after an explicit edit.

    // const [displayOptions, setDisplayOptions] = useState({
    //     json: false, index: false, paths: false,
    // });

    const isFiltered = (key, currentPath) => {
        // Special handling for start activity or regular filter
        const usingFilter =
            editedNode.data?.activityName === 'StartActivity'
                ? startActivityFilterKeys
                : filterKeys;

        let obj = usingFilter;
        for (let part of currentPath) {
            if (obj[part]) {
                obj = obj[part];
            } else if (obj['*']) {
                // Check if wildcard exists at this level, if it does it will filter any property for all keys at this level
                obj = obj['*'];
            } else {
                obj = null;
                break;
            }
        }

        return obj && (obj[key] === true || obj === true);
    };

    const getNestedValue = useCallback(
        (object, path) => getValueAtPath(object, getPathParts(path)),
        []
    );

    const visibleFields = useMemo(
        () => getVisibleFieldConfigs(editedNode),
        [editedNode]
    );
    const activityName = editedNode?.data?.activityName || 'default';
    const fieldGroups = useMemo(
        () => groupVisibleFields(activityName, visibleFields),
        [activityName, visibleFields]
    );
    const navigationProperty = fieldNavigation?.path?.split('.')[0];
    const hasNavigationField = visibleFields.some((field) => field.pathParts[1] === navigationProperty);
    const navigationInAdditionalFields = fieldGroups.some((group) => group.collapsible &&
        group.fields.some((field) => field.pathParts[1] === navigationProperty));
    // A trace may point at an imported field excluded by CLM visibility rules,
    // or at a declaration managed in the Variables pane. Inspect its stored
    // value without enabling that field or changing the workflow configuration.
    const inspectedValue = fieldNavigation && !hasNavigationField
        ? getValueAtPath(selectedNode.data, getPathParts(fieldNavigation.path)) : undefined;
    useEffect(() => {
        if (!isVisible || !fieldNavigation || handledFieldNavigation.current === fieldNavigation) return;
        handledFieldNavigation.current = fieldNavigation;
        if (navigationInAdditionalFields && additionalFieldsRef.current) {
            additionalFieldsRef.current.open = true;
        }
        return revealTraceField(fieldOwner, fieldNavigation);
    }, [fieldNavigation, fieldOwner, isVisible, navigationInAdditionalFields]);

    const commitDraftValues = useCallback((values) => {
        const original = synchronizedNodeRef.current;
        const changedProperties = new Set([...values.keys()]
            .map((path) => getPathParts(path)[1]).filter(Boolean));
        const updated = synchronizeConditionalFields(
            applyNodeDraftValues(original, values),
            changedProperties
        );
        handleUpdateNode(updated, original.data);
    }, [handleUpdateNode]);

    const scheduleNodePersistence = useCallback(
        (nextDraftValues) => {
            pendingDraftValuesRef.current = nextDraftValues;
            clearTimeout(persistenceTimerRef.current);
            persistenceTimerRef.current = setTimeout(() => {
                if (pendingDraftValuesRef.current !== nextDraftValues) return;
                pendingDraftValuesRef.current = null;
                commitDraftValues(nextDraftValues);
                setDraftValues((currentDraftValues) =>
                    currentDraftValues === nextDraftValues
                        ? new Map()
                        : currentDraftValues
                );
            }, 180);
        },
        [commitDraftValues]
    );

    const persistPendingNode = useCallback((clearDraft) => {
        clearTimeout(persistenceTimerRef.current);
        const pendingDraftValues = pendingDraftValuesRef.current;
        if (!pendingDraftValues) return;
        pendingDraftValuesRef.current = null;
        commitDraftValues(pendingDraftValues);
        if (clearDraft) setDraftValues(new Map());
    }, [commitDraftValues]);

    const flushNodePersistence = useCallback(
        () => persistPendingNode(true),
        [persistPendingNode]
    );

    useEffect(
        () => () => {
            persistPendingNode(false);
        },
        [persistPendingNode]
    );

    const handleInputChange = useCallback(
        (path, newValue, schemaType) => {
            const nextDraftValues = new Map(
                pendingDraftValuesRef.current ?? draftValues
            );
            const pathParts = getPathParts(path);
            const [draftPath, draftValue] = createFieldDraft(
                synchronizedNodeRef.current,
                pathParts,
                newValue,
                schemaType
            );
            nextDraftValues.set(draftPath, draftValue);
            pendingDraftValuesRef.current = nextDraftValues;
            setDraftValues(nextDraftValues);
            scheduleNodePersistence(nextDraftValues);
        },
        [draftValues, scheduleNodePersistence]
    );

    const handleStructuredNodeUpdate = useCallback(
        (updatedNode) => {
            const validatedNode = withValidationState(updatedNode);
            clearTimeout(persistenceTimerRef.current);
            pendingDraftValuesRef.current = null;
            setDraftValues(new Map());
            handleUpdateNode(validatedNode, synchronizedNodeRef.current.data);
        },
        [handleUpdateNode]
    );

    return (
        <>
            <IconButton
                aria-label={isVisible ? 'Hide step settings' : 'Show step settings'}
                pos="absolute"
                right={5}
                top="64px"
                onClick={handleToggleVisibility}
                variant="ghost"
                zIndex={1}
            >
                {isVisible ? <FiEyeOff /> : <FiEye />}
            </IconButton>
            {isVisible && (
                <Box
                    role="region"
                    aria-label="Step settings"
                    w="20rem"
                    flexShrink={0}
                    backgroundColor="#fff"
                    borderLeft="1px solid #ccc"
                    overflowY="auto"
                    paddingTop={50}
                >
                    <Box marginTop="-3rem">
                        <Flex direction="column" gap={3} bg="#FAFAFA" p={4}>
                            <Text pb={1} fontWeight="bold">
                                Dev Tools
                            </Text>
                            <SettingsCheckbox checked={displayJson} onCheckedChange={setDisplayJson}>
                                Json
                            </SettingsCheckbox>
                            <SettingsCheckbox checked={displayIndex} onCheckedChange={setDisplayIndex}>
                                Group Index
                            </SettingsCheckbox>
                            <SettingsCheckbox checked={displayPaths} onCheckedChange={setDisplayPaths}>
                                Paths
                            </SettingsCheckbox>
                            <SettingsCheckbox checked={displayIsArray} onCheckedChange={setDisplayIsArray}>
                                isArray
                            </SettingsCheckbox>
                        </Flex>
                        <Box>
                            <Box p={4}>
                                <VStack gap={6} align="stretch">
                                    {fieldGroups.map((group) => {
                                        const fields = group.fields.map((field) => (
                                            <SettingsField
                                                key={field.path}
                                                field={field}
                                                fieldOwner={fieldOwner}
                                                inputValue={getValueAtPath(
                                                    editedNode,
                                                    field.pathParts
                                                )}
                                                editedNode={editedNode}
                                                currentActivityName={activityName}
                                                displayPaths={displayPaths}
                                                displayIsArray={
                                                    displayIsArray
                                                }
                                                handleInputChange={
                                                    handleInputChange
                                                }
                                                handleInputBlur={
                                                    flushNodePersistence
                                                }
                                                handleStructuredNodeUpdate={
                                                    handleStructuredNodeUpdate
                                                }
                                                getNestedValue={
                                                    getNestedValue
                                                }
                                            />
                                        ));
                                        if (group.collapsible) return (
                                            <Box as="details" ref={additionalFieldsRef} key={group.key} className="additional-step-fields">
                                                <Box as="summary" fontWeight="semibold" fontSize="sm">
                                                    <FiChevronRight aria-hidden="true" focusable="false" />
                                                    {group.label}
                                                </Box>
                                                <VStack mt={4} gap={4} align="stretch">{fields}</VStack>
                                            </Box>
                                        );
                                        return (
                                            <VStack key={group.key} as={group.label ? 'section' : 'div'}
                                                aria-label={group.label || undefined} gap={4} align="stretch">
                                                {group.label && <Heading as="h3" size="sm">{group.label}</Heading>}
                                                {fields}
                                            </VStack>
                                        );
                                    })}
                                    {fieldNavigation && !hasNavigationField && (
                                        <Field.Root data-field-owner={fieldOwner} data-field-path={`data.${fieldNavigation.path}`} tabIndex={-1}>
                                            <Field.Label>{formatTraceLocation(fieldNavigation)}</Field.Label>
                                            <Textarea readOnly value={typeof inspectedValue === 'string' ? inspectedValue : JSON.stringify(inspectedValue, null, 2) ?? ''} />
                                            <Field.HelperText>This stored value is not editable in the current step settings.</Field.HelperText>
                                        </Field.Root>
                                    )}
                                </VStack>
                            </Box>
                        </Box>

                        {displayJson && (
                            <JsonView
                                data={{
                                    id: editedNode.id,
                                    ...editedNode.data,
                                }}
                                // data={editedNode}
                                shouldExpandNode={allExpanded}
                                style={defaultStyles}
                            />
                        )}
                    </Box>
                </Box>
            )}
        </>
    );
};

export default memo(DeepFieldExplorer);
