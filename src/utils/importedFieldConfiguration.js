const primitiveInputTypes = {
    Bool: 'Bool',
    Date: 'Date',
    Number: 'Number',
    Percentage: 'Number',
    String: 'String',
    Time: 'Time',
    Url: 'Url',
};

const humanizeProperty = (property) =>
    property
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .replace(/^./, (character) => character.toUpperCase());

const isSerializedField = (value) =>
    value !== null &&
    typeof value === 'object' &&
    typeof value.type === 'string';

const managedFieldLocations = {
    'StartActivity.name': 'canvas-start-node',
    'StartActivity.definedVariables': 'variables-pane',
};

const getFieldProperty = (field) =>
    field.path.replace(/^data\./, '').split('.')[0];

const getManifestIndex = (activityFieldManifest) =>
    new Map(
        Object.entries(activityFieldManifest).map(
            ([activityName, fields]) => [
                activityName,
                new Map(
                    fields.map((field) => [
                        getFieldProperty(field),
                        field,
                    ])
                ),
            ]
        )
    );

const getTemplateCells = (templateDataMapping) =>
    Object.values(templateDataMapping).flat();

export const createImportedFieldConfig = (property, serializedField) => {
    if (!isSerializedField(serializedField)) return null;

    const inputType = primitiveInputTypes[serializedField.type];
    const usesJsonEditor =
        !inputType ||
        (serializedField.value !== null &&
            typeof serializedField.value === 'object');

    return {
        path: `data.${property}.value`,
        pathParts: ['data', property, 'value'],
        dependencyConfigs: [],
        config: {
            displayName: humanizeProperty(property),
            type: usesJsonEditor ? 'ImportedJson' : inputType,
            schemaType: serializedField.type,
            control: {
                kind: usesJsonEditor ? 'importedJson' : 'importedPrimitive',
            },
            serialization: {
                schemaType: serializedField.type,
                presence: 'imported',
                cardinality: Array.isArray(serializedField.value)
                    ? 'many'
                    : 'one',
            },
            evidence: {
                source: 'imported-workflow',
                property,
                verified: true,
            },
        },
    };
};

export const getImportedFieldConfigs = (node, configuredFields = []) => {
    const configuredProperties = new Set(
        configuredFields.map((field) => field.pathParts?.[1])
    );

    return Object.entries(node?.data || {})
        .filter(
            ([property, value]) =>
                !configuredProperties.has(property) &&
                property !== 'definedVariables' &&
                !(
                    node?.data?.activityName === 'StartActivity' &&
                    property === 'name'
                ) &&
                isSerializedField(value)
        )
        .map(([property, value]) =>
            createImportedFieldConfig(property, value)
        );
};

export const createFieldParityReport = ({
    activityFieldManifest,
    stepDataMapping,
    templateDataMapping,
    workflowExports = [],
    officialUnmodeledActivities = [],
}) => {
    const manifestIndex = getManifestIndex(activityFieldManifest);
    const knownPaths = new Map(
        [...manifestIndex].map(([activityName, fields]) => [
            activityName,
            new Set(fields.keys()),
        ])
    );
    const staticGaps = new Map();
    const wrapperConflicts = new Map();
    const wrappers = new Map();
    const observedTypes = new Map();
    const observationSources = new Map();

    const inspect = (activityName, data, source) => {
        if (typeof activityName !== 'string') return;
        for (const [property, value] of Object.entries(data || {})) {
            if (!isSerializedField(value)) continue;
            if (!knownPaths.get(activityName)?.has(property)) {
                const key = `${activityName}.${property}`;
                if (!staticGaps.has(key)) {
                    staticGaps.set(key, {
                        activityName,
                        property,
                        schemaType: value.type,
                        source,
                        handling:
                            managedFieldLocations[key] ||
                            'imported-field-fallback',
                    });
                }
            }
            const key = `${activityName}.${property}`;
            const fieldTypes = observedTypes.get(key) || new Set();
            fieldTypes.add(value.type);
            observedTypes.set(key, fieldTypes);
            const sourcesByType =
                observationSources.get(key) || new Map();
            const typeSources =
                sourcesByType.get(value.type) || new Set();
            typeSources.add(source);
            sourcesByType.set(value.type, typeSources);
            observationSources.set(key, sourcesByType);
            const existingType = wrappers.get(key);
            if (
                existingType &&
                existingType !== value.type &&
                existingType !== 'Expression' &&
                value.type !== 'Expression'
            ) {
                const conflictKey =
                    `${key}.${existingType}.${value.type}`;
                if (!wrapperConflicts.has(conflictKey)) {
                    wrapperConflicts.set(conflictKey, {
                        activityName,
                        property,
                        firstType: existingType,
                        conflictingType: value.type,
                        source,
                    });
                }
            } else {
                wrappers.set(key, value.type);
            }
        }
    };

    for (const [activityName, definition] of Object.entries(
        stepDataMapping
    )) {
        inspect(activityName, definition.type, 'fresh-step');
    }
    for (const cell of getTemplateCells(templateDataMapping)) {
        inspect(cell.activityName, cell, 'template-export');
    }
    for (const workflow of workflowExports) {
        for (const cell of workflow?.cells || []) {
            inspect(cell.activityName, cell, 'bundled-export');
        }
    }

    const activityEntries = Object.entries(
        activityFieldManifest
    ).filter(([activityName]) => activityName !== 'default');
    const fields = activityEntries.flatMap(([, activityFields]) =>
        activityFields
    );
    const evidence = {
        'fresh-step': 0,
        'template-export': 0,
        'bundled-export': 0,
        'configured-reference': 0,
    };
    const referenceOnly = [];
    let officialBehaviorFieldCount = 0;
    for (const [activityName, activityFields] of activityEntries) {
        for (const field of activityFields) {
            if (field.config.evidence?.behavior?.verified) {
                officialBehaviorFieldCount++;
            }
            if (field.config.serialization.presence === 'baseline') {
                evidence['fresh-step']++;
                continue;
            }
            const property = getFieldProperty(field);
            const types =
                observedTypes.get(`${activityName}.${property}`) ||
                new Set();
            if (types.has(field.config.schemaType)) {
                const sources = observationSources
                    .get(`${activityName}.${property}`)
                    ?.get(field.config.schemaType);
                if (sources?.has('template-export')) {
                    evidence['template-export']++;
                } else {
                    evidence['bundled-export']++;
                }
                continue;
            }
            evidence['configured-reference']++;
            referenceOnly.push({
                activityName,
                property,
                schemaType: field.config.schemaType,
                behaviorVerified:
                    field.config.evidence?.behavior?.verified === true,
                behaviorSource:
                    field.config.evidence?.behavior?.url ||
                    field.config.evidence?.behavior?.source ||
                    null,
            });
        }
    }
    const referenceOnlyByActivity = Object.entries(
        referenceOnly.reduce((groups, field) => {
            const fields = groups[field.activityName] || [];
            fields.push({
                property: field.property,
                schemaType: field.schemaType,
                behaviorVerified: field.behaviorVerified,
                behaviorSource: field.behaviorSource,
            });
            groups[field.activityName] = fields;
            return groups;
        }, {})
    )
        .map(([activityName, fields]) => ({ activityName, fields }))
        .sort((left, right) =>
            left.activityName.localeCompare(right.activityName)
        );
    const referenceOnlyBehaviorUnverified = referenceOnly.filter(
        (field) => !field.behaviorVerified
    );
    const unmodeledOfficialActivities = officialUnmodeledActivities.map(
        (activity) => ({
            ...activity,
            status: 'needs-fresh-drag-export',
            serializationKnown: false,
        })
    );

    return {
        freshStepActivityCount: Object.keys(stepDataMapping).length,
        configuredActivityCount: activityEntries.length,
        fieldCount: fields.length,
        evidence,
        officialBehaviorFieldCount,
        referenceOnlyCount: referenceOnly.length,
        referenceOnlyBehaviorUnverifiedCount:
            referenceOnlyBehaviorUnverified.length,
        referenceOnlyBehaviorUnverified:
            referenceOnlyBehaviorUnverified,
        referenceOnlyByActivity,
        unmodeledOfficialActivityCount:
            unmodeledOfficialActivities.length,
        unmodeledOfficialActivities,
        staticGaps: [...staticGaps.values()],
        importedFallbackCoverage: true,
        wrapperConflicts: [...wrapperConflicts.values()],
    };
};

export const verifyWorkflowExport = ({
    workflow,
    activityFieldManifest,
}) => {
    if (!workflow || !Array.isArray(workflow.cells)) {
        throw new Error('Workflow JSON must contain a cells array.');
    }

    const manifestIndex = getManifestIndex(activityFieldManifest);
    const results = {
        activityCount: 0,
        serializedFieldCount: 0,
        exactStaticFields: [],
        expressionFields: [],
        wrapperVariants: [],
        importedFallbackFields: [],
        managedFields: [],
    };
    const activities = new Set();

    for (const cell of workflow.cells) {
        if (typeof cell.activityName !== 'string') continue;
        activities.add(cell.activityName);
        const activityFields = manifestIndex.get(cell.activityName);
        for (const [property, value] of Object.entries(cell)) {
            if (!isSerializedField(value)) continue;
            results.serializedFieldCount++;
            const key = `${cell.activityName}.${property}`;
            if (managedFieldLocations[key]) {
                results.managedFields.push({
                    activityName: cell.activityName,
                    property,
                    schemaType: value.type,
                    handling: managedFieldLocations[key],
                });
                continue;
            }
            const field = activityFields?.get(property);
            if (!field) {
                results.importedFallbackFields.push({
                    activityName: cell.activityName,
                    property,
                    schemaType: value.type,
                });
                continue;
            }
            if (
                value.type === 'Expression' &&
                field.config.control?.expression
            ) {
                results.expressionFields.push({
                    activityName: cell.activityName,
                    property,
                    configuredSchemaType: field.config.schemaType,
                });
                continue;
            }
            if (value.type === field.config.schemaType) {
                results.exactStaticFields.push({
                    activityName: cell.activityName,
                    property,
                    schemaType: value.type,
                });
                continue;
            }
            results.wrapperVariants.push({
                activityName: cell.activityName,
                property,
                configuredSchemaType: field.config.schemaType,
                importedSchemaType: value.type,
                handling: 'imported-wrapper-preserved',
            });
        }
    }

    results.activityCount = activities.size;
    return results;
};

export { humanizeProperty, isSerializedField };
