import editorContractsCapture from '../clm-editor-contracts.capture.json' with { type: 'json' };

const activities = editorContractsCapture.activities || {};

const isTrue = (value) => value === true || value === 'true';

const getNodePropertyValue = (node, property) => {
    const field = node?.data?.[property];
    return field?.value ?? field;
};

const hasSerializedValue = (node, property) => {
    const field = node?.data?.[property];
    if (field === null || field === undefined) return false;
    if (typeof field !== 'object' || !Object.hasOwn(field, 'value')) {
        return true;
    }
    if (Array.isArray(field.value)) return field.value.length > 0;
    return field.value !== null && field.value !== undefined;
};

export const evaluateClmPredicate = (predicate, node) => {
    if (!predicate || typeof predicate !== 'object') return true;
    if (Array.isArray(predicate.or)) {
        return predicate.or.some((item) =>
            evaluateClmPredicate(item, node)
        );
    }
    if (Array.isArray(predicate.and)) {
        return predicate.and.every((item) =>
            evaluateClmPredicate(item, node)
        );
    }

    if (
        predicate.customObjectMatchesTypeAndValue &&
        typeof predicate.customObjectMatchesTypeAndValue ===
            'object'
    ) {
        return Object.entries(
            predicate.customObjectMatchesTypeAndValue
        ).every(([property, expected]) => {
            const actual = node?.data?.[property];
            return (
                actual?.type === expected?.type &&
                actual?.value === expected?.value
            );
        });
    }

    if (
        predicate.customEqObject &&
        typeof predicate.customEqObject === 'object'
    ) {
        return Object.entries(predicate.customEqObject).every(
            ([property, expected]) =>
                getNodePropertyValue(node, property) ===
                (expected?.value ?? expected)
        );
    }

    if (
        predicate.customNotEqObject &&
        typeof predicate.customNotEqObject === 'object'
    ) {
        return Object.entries(predicate.customNotEqObject).every(
            ([property, expected]) =>
                getNodePropertyValue(node, property) !==
                (expected?.value ?? expected)
        );
    }

    if (
        predicate.customObjectValueExists &&
        typeof predicate.customObjectValueExists === 'object'
    ) {
        return Object.keys(predicate.customObjectValueExists).every(
            (property) => hasSerializedValue(node, property)
        );
    }
    return true;
};

export const getClmVisibilityRules = (propertyContract) =>
    (propertyContract?.when || []).filter(
        (rule) =>
            rule &&
            typeof rule === 'object' &&
            !rule.action
    );

export const isClmContractFieldVisible = (node, rules = []) =>
    rules.every((rule) => evaluateClmPredicate(rule, node));

const choicesFromContract = (contract) =>
    (contract.radioOptions || contract.options || []).map(
        (option) => ({
            displayName:
                option.attrs?.label ??
                option.label ??
                option.name ??
                String(option.attrs?.value ?? option.value ?? ''),
            value: option.attrs?.value ?? option.value ?? '',
        })
    );

const variableTypesFromContract = (contract) =>
    contract.filters?.displayType ||
    contract.createUseVariable?.useVariable?.chooser?.filters
        ?.displayType ||
    [
        contract.createUseVariable?.createVariable?.variableType,
    ].filter(Boolean);

const chooserControlFromContract = (contract) => {
    const sourceMap = {
        'springcm-document-modal': {
            chooserKind: 'document',
            sources: ['path', 'variable', 'specific'],
        },
        'springcm-folder-modal': {
            chooserKind: 'folder',
            sources: ['path', 'variable', 'specific'],
        },
        'springcm-participant-chooser-with-default': {
            chooserKind: 'participant',
            sources: [
                'default',
                'user',
                'contact',
                'group',
                'email',
                'phone',
                'variable',
            ],
        },
        'springcm-participant-modal': {
            chooserKind: 'participant',
            sources: [
                'user',
                'contact',
                'group',
                'email',
                'phone',
                'variable',
            ],
        },
        'springcm-participant-modal-no-groups': {
            chooserKind: 'participant',
            sources: [
                'user',
                'contact',
                'email',
                'phone',
                'variable',
            ],
        },
        'springcm-participant-modal-no-contacts': {
            chooserKind: 'participant',
            sources: [
                'user',
                'group',
                'email',
                'phone',
                'variable',
            ],
        },
        'springcm-participant-modal-no-contacts-no-groups': {
            chooserKind: 'participant',
            sources: ['user', 'email', 'phone', 'variable'],
        },
        'springcm-workerpool-modal': {
            chooserKind: 'taskGroup',
            sources: ['taskGroup', 'variable'],
        },
        'springcm-groups-modal': {
            chooserKind: 'group',
            sources: ['group', 'variable'],
        },
    };
    const details = sourceMap[contract.type];
    if (!details) return null;
    return {
        kind: 'chooser',
        implemented: true,
        ...details,
    };
};

const getContractInputType = (contract) => {
    if (contract.type === 'springcm-redactor') return 'RichText';
    if (contract.type === 'springcm-checkbox') return 'Bool';
    if (contract.type === 'springcm-colorpicker') return 'Color';
    if (contract.type === 'springcm-radio-group') return 'Radio';
    if (
        ['springcm-dropdown', 'springcm-dropdown-dynamic-options'].includes(
            contract.type
        )
    ) {
        return 'Choice';
    }
    if (contract.type === 'springcm-input') {
        if (contract.attrs?.type === 'area') return 'Textarea';
        if (contract.valueType === 'Number') return 'Number';
        return 'String';
    }
    return 'Variable';
};

const getContractControl = (contract) => {
    const chooser = chooserControlFromContract(contract);
    if (chooser) return chooser;
    if (contract.type === 'springcm-variable-chooser') {
        return {
            kind: 'existingVariable',
            collection: isTrue(contract.attrs?.['has-multiple']),
            variableTypes: variableTypesFromContract(contract),
        };
    }
    if (contract.type === 'springcm-variable-create') {
        return {
            kind: 'outputVariable',
            variableTypes: variableTypesFromContract(contract),
        };
    }
    if (contract.type === 'springcm-webservice-modal') {
        return { kind: 'webServiceDetails' };
    }
    return null;
};

export const createClmContractField = (
    activityName,
    property,
    contract
) => {
    const control = getContractControl(contract);
    const choices = choicesFromContract(contract);
    const multiple =
        isTrue(
            contract.modal &&
                Object.values(contract.modal)[0]?.attrs?.[
                    'has-multiple'
                ]
        ) ||
        isTrue(contract.attrs?.['has-multiple']);
    return {
        path: `data.${property}.value`,
        config: {
            displayName: contract.label ?? null,
            type: getContractInputType(contract),
            schemaType: contract.valueType || 'String',
            required: isTrue(
                contract.attrs?.['is-required'] ??
                    contract.input?.attrs?.['is-required']
            ),
            placeholder:
                contract.attrs?.placeholder ||
                contract.input?.attrs?.placeholder ||
                '',
            ...(choices.length > 0 ? { choices } : {}),
            ...(multiple ? { isArray: true } : {}),
            ...(control
                ? {
                      control: {
                          ...control,
                          expression: contract.expression === true,
                      },
                  }
                : {}),
            visibilityRules: getClmVisibilityRules(contract),
            officialControlType: contract.type,
            defaultPropertyValue: contract.defaultPropertyValue,
            serialization: {
                schemaType: contract.valueType || 'String',
                presence: 'optional',
                cardinality: multiple ? 'many' : 'one',
            },
            evidence: {
                source: 'authenticated-designer-contract',
                activityName,
                property,
                verified: true,
                behavior: {
                    verified: true,
                    source: 'authenticated-designer-contract',
                },
                schemaSource: 'authenticated-designer-contract',
                schemaVerified: true,
            },
        },
    };
};

export const getClmActivityContract = (activityName) =>
    activities[activityName] || null;

export const getClmContractActivityNames = () =>
    Object.keys(activities);

export const getClmContractFields = (activityName) => {
    const activity = getClmActivityContract(activityName);
    if (!activity) return [];
    return Object.entries(activity.props || {}).map(
        ([property, contract]) =>
            createClmContractField(
                activityName,
                property,
                contract
            )
    );
};

export const mergeClmContractFields = (
    activityName,
    configuredFields
) => {
    const activity = getClmActivityContract(activityName);
    if (!activity) return configuredFields;
    const contracts = activity.props || {};
    const configuredProperties = new Set(
        configuredFields.map((field) =>
            field.path.replace(/^data\./, '').split('.')[0]
        )
    );
    const enriched = configuredFields.map((field) => {
        const property = field.path
            .replace(/^data\./, '')
            .split('.')[0];
        const contract = contracts[property];
        if (!contract) return field;
        const official = createClmContractField(
            activityName,
            property,
            contract
        );
        const existingControl = field.config.control;
        return {
            ...field,
            config: {
                ...field.config,
                displayName:
                    official.config.displayName ??
                    field.config.displayName,
                required: official.config.required,
                placeholder:
                    official.config.placeholder ||
                    field.config.placeholder,
                ...(official.config.choices
                    ? { choices: official.config.choices }
                    : {}),
                ...([
                    'Choice',
                    'Radio',
                    'RichText',
                ].includes(official.config.type)
                    ? { type: official.config.type }
                    : {}),
                visibilityRules:
                    official.config.visibilityRules,
                officialControlType:
                    official.config.officialControlType,
                ...(existingControl
                    ? {
                          control: {
                              ...existingControl,
                              expression:
                                  contract.expression === true ||
                                  existingControl.expression === true,
                          },
                      }
                    : {}),
                evidence: official.config.evidence,
            },
        };
    });
    return [
        ...enriched,
        ...getClmContractFields(activityName).filter(
            (field) =>
                !configuredProperties.has(
                    field.path.replace(/^data\./, '').split('.')[0]
                )
        ),
    ];
};

const getPredicateProperties = (predicate) => {
    if (!predicate || typeof predicate !== 'object') return [];
    const nested = [...(predicate.or || []), ...(predicate.and || [])]
        .flatMap(getPredicateProperties);
    const direct = [
        predicate.customEqObject,
        predicate.customNotEqObject,
        predicate.customObjectMatchesTypeAndValue,
        predicate.customObjectValueExists,
    ]
        .filter(Boolean)
        .flatMap((value) => Object.keys(value));
    return [...new Set([...nested, ...direct])];
};

export const getUnsetClmConditionalProperties = (
    node,
    changedProperties = new Set()
) => {
    const activity = getClmActivityContract(node?.data?.activityName);
    if (!activity) return [];
    return Object.entries(activity.props || {})
        .filter(([, contract]) =>
            (contract.when || []).some(
                (rule) =>
                    rule?.otherwise?.unset === true &&
                    !rule.action &&
                    getPredicateProperties(rule).some((property) =>
                        changedProperties.has(property)
                    )
            )
        )
        .filter(([, contract]) =>
            !isClmContractFieldVisible(
                node,
                getClmVisibilityRules(contract)
            )
        )
        .map(([property]) => property);
};
