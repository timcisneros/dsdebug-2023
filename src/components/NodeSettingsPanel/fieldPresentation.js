import { displayNameMapping } from './InputData.js';
import { stepFieldDefaultMapping } from '../SidePanel/Steps/StepData.js';
import { evaluateClmFieldVisibility, getClmActivityContract } from '../../utils/clmEditorContracts.js';
import { getImportedFieldConfigs } from '../../utils/importedFieldConfiguration.js';
import { hasFieldValue } from '../../utils/fieldValidation.js';
import { updateValueAtPath } from '../../utils/nodeDraft.js';

const pathPartsCache = new Map();
export const getPathParts = (path) => {
    let pathParts = pathPartsCache.get(path);
    if (!pathParts) {
        pathParts = path.split('.');
        pathPartsCache.set(path, pathParts);
    }
    return pathParts;
};

const compiledDisplayNameMapping = Object.fromEntries(
    Object.entries(displayNameMapping).map(([activityName, fieldConfigs]) => [
        activityName,
        fieldConfigs.map((fieldConfig) => ({
            ...fieldConfig,
            pathParts: getPathParts(fieldConfig.path),
            dependencyConfigs: (
                Array.isArray(fieldConfig.config?.dependsOn)
                    ? fieldConfig.config.dependsOn
                    : fieldConfig.config?.dependsOn
                      ? [fieldConfig.config.dependsOn]
                      : []
            ).map((dependency) => ({
                ...dependency,
                pathParts: getPathParts(dependency.path),
            })),
        })),
    ])
);

const getActivityFieldConfigs = (activityName) =>
    compiledDisplayNameMapping[activityName] ||
    compiledDisplayNameMapping.default;

const doesPathMatchPattern = (patternParts, pathParts) =>
    patternParts.length === pathParts.length &&
    patternParts.every(
        (patternPart, index) =>
            patternPart === '*' || patternPart === pathParts[index]
    );

export const getDisplayName = (path, activityName) => {
    const pathParts = getPathParts(path);
    const matchingConfig = getActivityFieldConfigs(activityName).find(
        (config) => doesPathMatchPattern(config.pathParts, pathParts)
    );
    return matchingConfig?.config?.displayName || path;
};

export const getValueAtPath = (currentValue, pathParts, pathIndex = 0) => {
    if (pathIndex === pathParts.length) return currentValue;
    if (currentValue === null || currentValue === undefined) return undefined;

    const currentPart = pathParts[pathIndex];
    if (currentPart === '*') {
        const values = Array.isArray(currentValue)
            ? currentValue
            : Object.values(currentValue);
        for (const value of values) {
            const result = getValueAtPath(value, pathParts, pathIndex + 1);
            if (result !== undefined) return result;
        }
        return undefined;
    }

    return getValueAtPath(
        currentValue[currentPart],
        pathParts,
        pathIndex + 1
    );
};

export const getNodeFieldConfigs = (node) => {
    const activityName = node?.data?.activityName || 'default';
    const configuredFields = getActivityFieldConfigs(activityName);
    return [
        ...configuredFields,
        ...getImportedFieldConfigs(node, configuredFields),
    ];
};

export const getVisibleFieldConfigs = (node) => {
    const cell = node?.data;
    const contracts = getClmActivityContract(cell?.activityName)?.props || {};
    const visibility = evaluateClmFieldVisibility(cell);
    return getNodeFieldConfigs(node).filter((field) => {
        if (field.config?.editorVisible === false) return false;
        const property = field.pathParts[1];
        // Local dependencies describe fields for which we have no capture.
        if (Object.hasOwn(contracts, property)) return visibility.active(property) !== false;
        return field.dependencyConfigs.every((dependency) => {
            const value = getValueAtPath(node, dependency.pathParts);
            return (value?.value ?? value) === dependency.value;
        });
    });
};

export const groupVisibleFields = (activityName, fields) => {
    const contract = getClmActivityContract(activityName);
    if (!contract?.propGroups || !Object.keys(contract.propGroups).length) {
        return [{ key: '', label: '', fields }];
    }

    const groups = new Map(Object.entries(contract.propGroups)
        .sort(([, a], [, b]) => a.index - b.index)
        .map(([key, group]) => [key, {
            key,
            label: key.endsWith(' -noaccordion') ? '' : group.label?.trim(),
            fields: [],
        }]));
    const stepProperties = groups.get('Step Properties') ?? groups.values().next().value;
    const extras = { key: 'additional-fields', label: 'Additional fields', collapsible: true, fields: [] };
    const properties = new Map();

    for (const field of fields) {
        const property = field.pathParts[1];
        if (!properties.has(property)) properties.set(property, []);
        properties.get(property).push(field);
    }
    // The common name and description appear before activity-specific fields.
    for (const property of ['name', 'stepDescription']) {
        if (Object.hasOwn(contract.props, property)) continue;
        stepProperties.fields.push(...(properties.get(property) || []));
        properties.delete(property);
    }
    for (const [property, { group }] of Object.entries(contract.props)) {
        const matching = properties.get(property);
        if (!matching) continue;
        if (group && !groups.has(group)) groups.set(group, { key: group, label: '', fields: [] });
        (groups.get(group) ?? stepProperties).fields.push(...matching);
        properties.delete(property);
    }
    extras.fields.push(...[...properties.values()].flat());
    return [...groups.values(), extras].filter((group) => group.fields.length);
};

export const hydrateSelectedNodeFields = (node) => {
    const activityName = node?.data?.activityName;
    const defaults = stepFieldDefaultMapping[activityName]?.type;
    if (!defaults) return node;

    const configuredProperties = new Set(
        getActivityFieldConfigs(activityName)
            .filter(
                (field) =>
                    field.pathParts?.length === 3 &&
                    field.pathParts[0] === 'data' &&
                    field.pathParts[2] === 'value'
            )
            .map((field) => field.pathParts[1])
    );

    return Object.entries(defaults).reduce(
        (hydratedNode, [property, wrapper]) => {
            if (
                !configuredProperties.has(property) ||
                hydratedNode.data?.[property] !== undefined ||
                !wrapper ||
                typeof wrapper.type !== 'string'
            ) {
                return hydratedNode;
            }
            return updateValueAtPath(
                hydratedNode,
                ['data', property],
                structuredClone(wrapper)
            );
        },
        node
    );
};

export const getNodeValidationErrors = (node) =>
    getVisibleFieldConfigs(node)
        .filter(
            (field) =>
                field.config?.required &&
                !hasFieldValue(
                    field,
                    getValueAtPath(node, field.pathParts)
                )
        )
        .map((field) => ({
            path: field.path,
            displayName: getDisplayName(
                field.path,
                node?.data?.activityName || 'default'
            ),
        }));
