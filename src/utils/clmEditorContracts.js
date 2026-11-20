import { evaluateClmPredicate, evaluateClmPredicateWithLookup, unknownClmValue } from './clmPredicates.js';
export { evaluateClmPredicate } from './clmPredicates.js';

import editorContractsCapture from '../clm-editor-contracts.capture.json' with { type: 'json' };

const activities = editorContractsCapture.activities || {};

const isTrue = (value) => value === true || value === 'true';

export const getClmVisibilityRules = (propertyContract) =>
    (propertyContract?.when || []).filter(
        (rule) =>
            rule &&
            typeof rule === 'object' &&
            !rule.action
    );

export const isClmContractFieldVisible = (node, rules = []) =>
    rules.every((rule) => evaluateClmPredicate(rule, node) !== false);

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
    // Runtime dropdown choices are not part of the captured catalog. Keep the
    // stored selection inspectable without inventing options or an empty list.
    if (contract.type === 'springcm-dropdown-dynamic-options' && !contract.options?.length) return 'ReadOnly';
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
    if (contract.type === 'springcm-dropdown-dynamic-options') return { kind: 'dynamicChoice' };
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
    Object.hasOwn(activities, activityName) ? activities[activityName] : null;

export const getClmContractActivityNames = () =>
    Object.keys(activities);

export const getClmContractFields = (activityName) => {
    const activity = getClmActivityContract(activityName);
    if (!activity) return [];
    return Object.entries(activity.props || {})
        // Navigation and service-action buttons are presentation controls, not
        // editable workflow values. Do not fabricate variable inputs for them.
        .filter(([, contract]) => !(contract.type === 'springcm-link' && (contract.hrefSource || contract.actionSource)))
        .map(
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
    const nested = ['or', 'and', 'nor']
        .flatMap((operator) => Object.values(predicate[operator] || {}))
        .concat(predicate.not || [])
        .flatMap(getPredicateProperties);
    const direct = [
        predicate.customEqObject,
        predicate.customNotEqObject,
        predicate.customObjectMatchesTypeAndValue,
        predicate.customObjectValueExists,
        predicate.customObjectValueChanged,
    ]
        .filter(Boolean)
        .flatMap((value) => Object.keys(value).map((path) => path.split('/')[0]));
    return [...new Set([...nested, ...direct])];
};

const visibilityByActivity = Object.fromEntries(Object.entries(activities).map(([activityName, activity]) => [
    activityName,
    Object.entries(activity.props || {}).flatMap(([property, contract]) => {
        const rules = getClmVisibilityRules(contract);
        return rules.length ? [[property, rules.map((predicate) => ({
            predicate,
            unset: predicate.otherwise?.unset === true,
            dependencies: getPredicateProperties(predicate),
        }))]] : [];
    }),
]));

// Evaluate the Inspector cascade on a detached view. For a committed edit,
// restrict unsets to rules affected by that edit or by a preceding unset.
export const evaluateClmFieldVisibility = (cell, changedProperties) => {
    const activityName = cell?.activityName;
    const props = getClmActivityContract(activityName)?.props || {};
    const rulesByProperty = Object.hasOwn(visibilityByActivity, activityName)
        ? visibilityByActivity[activityName] : [];
    const affected = changedProperties ? new Set(changedProperties) : null;
    const states = new Map();
    const removed = new Set();
    const uncertain = new Set();
    const getValue = (path) => {
        const [property, ...children] = path.split('/');
        if (removed.has(property)) return undefined;
        if (uncertain.has(property)) return unknownClmValue;
        const contract = props[property];
        const value = cell?.[property] !== undefined ? cell[property] : Object.hasOwn(contract || {}, 'defaultPropertyValue')
            ? { type: contract.valueType, value: contract.defaultPropertyValue }
            : undefined;
        return children.reduce((parent, key) => parent?.[key], value);
    };
    while (true) {
        const unsets = new Set();
        const possibleUnsets = new Set();
        for (const [property, rules] of rulesByProperty) {
            const results = rules.map(({ predicate }) => evaluateClmPredicateWithLookup(predicate, getValue));
            states.set(property, results.includes(false) ? false : results.includes(null) ? null : true);
            if (removed.has(property)) continue;
            rules.forEach(({ unset, dependencies }, index) => {
                if (!unset || (affected && !dependencies.some((dependency) => affected.has(dependency)))) return;
                if (results[index] === false) unsets.add(property);
                if (results[index] === null && !uncertain.has(property)) possibleUnsets.add(property);
            });
        }
        if (!unsets.size && !possibleUnsets.size) break;
        for (const property of unsets) {
            removed.add(property);
            affected?.add(property);
        }
        for (const property of possibleUnsets) uncertain.add(property);
    }
    return {
        active: (property) => states.has(property) ? states.get(property) : true,
        unsetProperties: [...removed],
    };
};

export const getUnsetClmConditionalProperties = (
    node,
    changedProperties = new Set()
) => evaluateClmFieldVisibility(node?.data, changedProperties).unsetProperties;
