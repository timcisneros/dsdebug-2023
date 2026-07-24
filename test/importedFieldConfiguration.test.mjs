import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import { activityFieldManifest } from '../src/components/NodeSettingsPanel/InputData.js';
import { officialUnmodeledActivities } from '../src/components/NodeSettingsPanel/OfficialActivityReference.js';
import { stepDataMapping } from '../src/components/SidePanel/Steps/StepData.js';
import { templateDataMapping } from '../src/components/SidePanel/Steps/templateData.js';
import {
    createFieldParityReport,
    createImportedFieldConfig,
    getImportedFieldConfigs,
    verifyWorkflowExport,
} from '../src/utils/importedFieldConfiguration.js';
import { updateConfiguredField } from '../src/utils/fieldConfiguration.js';

const dataDirectory = new URL('../data/', import.meta.url);
const bundledWorkflowExports = await Promise.all(
    (await readdir(dataDirectory))
        .filter((name) => name.endsWith('.json'))
        .map(async (name) =>
            JSON.parse(
                await readFile(new URL(name, dataDirectory), 'utf8')
            )
        )
);

test('imported primitive fields use their exact serialized wrapper', () => {
    const field = createImportedFieldConfig('tenantSetting', {
        type: 'Percentage',
        value: 25,
        templateTag: '#tenantSetting',
    });

    assert.equal(field.path, 'data.tenantSetting.value');
    assert.equal(field.config.type, 'Number');
    assert.equal(field.config.schemaType, 'Percentage');
    assert.equal(field.config.evidence.source, 'imported-workflow');
    assert.equal(field.config.evidence.verified, true);
});

test('typed SpringCM wrappers remain discoverable before a value is assigned', () => {
    const field = createImportedFieldConfig('outputDocuments', {
        type: 'Variable',
    });

    assert.equal(field.path, 'data.outputDocuments.value');
    assert.equal(field.config.schemaType, 'Variable');
    assert.equal(field.config.type, 'ImportedJson');
});

test('imported compound fields use the lossless JSON control', () => {
    const reference = {
        type: 'TenantSpecificReference',
        value: [{ id: 'abc', flags: { inherited: true } }],
    };
    const field = createImportedFieldConfig('tenantReference', reference);

    assert.equal(field.config.type, 'ImportedJson');
    assert.equal(field.config.control.kind, 'importedJson');
    assert.equal(field.config.schemaType, reference.type);
    assert.equal(field.config.serialization.cardinality, 'many');
});

test('imported discovery adds only typed fields missing from the manifest', () => {
    const configured = [
        {
            pathParts: ['data', 'name', 'value'],
        },
    ];
    const fields = getImportedFieldConfigs(
        {
            data: {
                activityName: 'TenantActivity',
                name: { type: 'String', value: 'Known' },
                extra: { type: 'String', value: 'Visible' },
                attrs: { ignored: true },
            },
        },
        configured
    );

    assert.deepEqual(
        fields.map((field) => field.path),
        ['data.extra.value']
    );
});

test('workflow-managed start fields are not duplicated in the settings pane', () => {
    const fields = getImportedFieldConfigs(
        {
            data: {
                activityName: 'StartActivity',
                name: { type: 'String', value: 'Start' },
                definedVariables: { type: 'Variable', value: [] },
                workflowTrigger: {
                    type: 'DocGenConfig',
                    value: [{ type: 'String', value: 'Trigger' }],
                },
            },
        },
        []
    );

    assert.deepEqual(
        fields.map((field) => field.path),
        ['data.workflowTrigger.value']
    );
});

test('parity reporting separates official behavior from wrapper evidence', () => {
    const report = createFieldParityReport({
        activityFieldManifest,
        stepDataMapping,
        templateDataMapping,
        workflowExports: bundledWorkflowExports,
        officialUnmodeledActivities,
    });
    const salesforce = report.referenceOnlyByActivity.find(
        ({ activityName }) =>
            activityName === 'SalesforceEtlActivity'
    );
    const form = salesforce.fields.find(
        ({ property }) => property === 'docLauncherForm'
    );

    assert.ok(report.officialBehaviorFieldCount > 0);
    assert.equal(form.behaviorVerified, true);
    assert.equal(
        form.behaviorSource,
        'authenticated-designer-contract'
    );
    assert.equal(report.evidence['configured-reference'] > 0, true);
});

test('editing an imported field preserves its wrapper and sibling data', () => {
    const node = {
        id: 'node-1',
        data: {
            activityName: 'TenantActivity',
            tenantSetting: {
                type: 'TenantNumber',
                value: 1,
                templateTag: '#tenantSetting',
            },
            untouched: { nested: true },
        },
    };
    const field = createImportedFieldConfig(
        'tenantSetting',
        node.data.tenantSetting
    );
    const updated = updateConfiguredField(node, field, 2);

    assert.deepEqual(updated, {
        id: 'node-1',
        data: {
            activityName: 'TenantActivity',
            tenantSetting: {
                type: 'TenantNumber',
                value: 2,
                templateTag: '#tenantSetting',
            },
            untouched: { nested: true },
        },
    });
});

test('all bundled fresh-step wrappers survive pane updates unchanged', () => {
    for (const [activityName, definition] of Object.entries(
        stepDataMapping
    )) {
        const fields = activityFieldManifest[activityName] || [];
        for (const field of fields) {
            if (field.path.split('.').length !== 3) continue;
            const property = field.path.split('.')[1];
            const wrapper = definition.type?.[property];
            if (!wrapper || typeof wrapper.type !== 'string') continue;
            const node = {
                data: structuredClone(definition.type),
            };
            const updated = updateConfiguredField(
                node,
                {
                    ...field,
                    pathParts: field.path.split('.'),
                },
                structuredClone(wrapper.value)
            );
            assert.deepEqual(
                updated.data[property],
                wrapper,
                `${activityName}.${property}`
            );
        }
    }
});

test('all configured bundled-template wrappers retain imported serialization', () => {
    for (const cells of Object.values(templateDataMapping)) {
        for (const cell of cells) {
            if (typeof cell.activityName !== 'string') continue;
            const fields = activityFieldManifest[cell.activityName] || [];
            const configuredProperties = new Set();
            for (const field of fields) {
                const property = field.path.split('.')[1];
                configuredProperties.add(property);
                if (field.path.split('.').length !== 3) continue;
                const wrapper = cell[property];
                if (!wrapper || typeof wrapper.type !== 'string') {
                    continue;
                }
                const updated = updateConfiguredField(
                    { data: { [property]: structuredClone(wrapper) } },
                    {
                        ...field,
                        pathParts: field.path.split('.'),
                    },
                    structuredClone(wrapper.value)
                );
                assert.deepEqual(
                    updated.data[property],
                    wrapper,
                    `${cell.activityName}.${property}`
                );
            }
            for (const [property, wrapper] of Object.entries(cell)) {
                if (
                    configuredProperties.has(property) ||
                    !wrapper ||
                    typeof wrapper.type !== 'string' ||
                    (cell.activityName === 'StartActivity' &&
                        ['name', 'definedVariables'].includes(property))
                ) {
                    continue;
                }
                const field = createImportedFieldConfig(
                    property,
                    wrapper
                );
                const updated = updateConfiguredField(
                    { data: { [property]: structuredClone(wrapper) } },
                    field,
                    structuredClone(wrapper.value)
                );
                assert.deepEqual(
                    updated.data[property],
                    wrapper,
                    `${cell.activityName}.${property} fallback`
                );
            }
        }
    }
});

test('workflow export verification separates exact, expression, variant, fallback, and managed fields', () => {
    const report = verifyWorkflowExport({
        activityFieldManifest,
        workflow: {
            cells: [
                {
                    activityName: 'StartActivity',
                    name: { type: 'String', value: 'Start' },
                    workflowTrigger: {
                        type: 'TenantTrigger',
                        value: { id: 'trigger-1' },
                    },
                },
                {
                    activityName: 'ApproveDocumentsActivity',
                    instructions: {
                        type: 'String',
                        value: 'Review',
                    },
                    notificationSubject: {
                        type: 'Expression',
                        value: { code: 'subject' },
                    },
                    checkoutDocuments: {
                        type: 'String',
                        value: 'false',
                    },
                },
            ],
        },
    });

    assert.equal(report.activityCount, 2);
    assert.equal(report.serializedFieldCount, 5);
    assert.equal(report.exactStaticFields.length, 1);
    assert.equal(report.expressionFields.length, 1);
    assert.equal(report.wrapperVariants.length, 1);
    assert.equal(report.importedFallbackFields.length, 1);
    assert.equal(report.managedFields.length, 1);
});

test('every bundled workflow export has complete static or managed coverage', () => {
    const allowedVariants = new Set([
        'ChoiceActivity.requiredCompletion.Percentage.Number',
        'ApproveDocumentsActivity.requiredApprovalCount.Percentage.Number',
    ]);

    for (const workflow of bundledWorkflowExports) {
        const report = verifyWorkflowExport({
            activityFieldManifest,
            workflow,
        });
        assert.deepEqual(report.importedFallbackFields, []);
        for (const variant of report.wrapperVariants) {
            assert.ok(
                allowedVariants.has(
                    [
                        variant.activityName,
                        variant.property,
                        variant.configuredSchemaType,
                        variant.importedSchemaType,
                    ].join('.')
                ),
                JSON.stringify(variant)
            );
        }
    }
});

test('parity report covers all bundled activity data without hiding static gaps', () => {
    const report = createFieldParityReport({
        activityFieldManifest,
        stepDataMapping,
        templateDataMapping,
        workflowExports: bundledWorkflowExports,
        officialUnmodeledActivities,
    });

    assert.equal(report.freshStepActivityCount, 101);
    assert.equal(report.configuredActivityCount, 103);
    assert.equal(report.fieldCount, 1033);
    assert.deepEqual(report.evidence, {
        'fresh-step': 866,
        'template-export': 27,
        'bundled-export': 0,
        'configured-reference': 140,
    });
    assert.equal(report.referenceOnlyCount, 140);
    assert.equal(report.referenceOnlyBehaviorUnverifiedCount, 0);
    assert.equal(report.unmodeledOfficialActivityCount, 10);
    assert.equal(
        report.unmodeledOfficialActivities.some(
            ({ displayName }) =>
                displayName === 'Use AI Data Insights'
        ),
        false
    );
    assert.deepEqual(
        stepDataMapping.UseNavigatorAIActivity.type.document,
        { type: 'Document', value: [] }
    );
    assert.deepEqual(
        stepDataMapping.UseNavigatorAIActivity.type.outputXml,
        { type: 'Variable' }
    );
    assert.deepEqual(
        report.unmodeledOfficialActivities.map(
            ({ displayName, status, serializationKnown }) => ({
                displayName,
                status,
                serializationKnown,
            })
        ),
        officialUnmodeledActivities.map(({ displayName }) => ({
            displayName,
            status: 'needs-fresh-drag-export',
            serializationKnown: false,
        }))
    );
    assert.deepEqual(
        report.referenceOnlyBehaviorUnverified.map(
            ({ activityName, property }) =>
                `${activityName}.${property}`
        ),
        []
    );
    assert.equal(report.importedFallbackCoverage, true);
    assert.deepEqual(
        report.staticGaps.map(
            ({ activityName, property }) => `${activityName}.${property}`
        ),
        [
            'StartActivity.name',
            'StartActivity.definedVariables',
            'StartActivity.workflowTrigger',
        ]
    );
    assert.equal(
        report.staticGaps.find(
            (field) => field.property === 'definedVariables'
        ).handling,
        'variables-pane'
    );
    assert.equal(
        report.staticGaps.find(
            (field) => field.property === 'workflowTrigger'
        ).handling,
        'imported-field-fallback'
    );
    assert.ok(
        report.referenceOnlyByActivity.some(
            ({ activityName, fields }) =>
                activityName === 'SplitDocumentActivity' &&
                fields.some(({ property }) => property === 'splitXml')
        )
    );
    assert.ok(
        report.wrapperConflicts.some(
            (conflict) =>
                conflict.activityName === 'ApproveDocumentsActivity' &&
                conflict.property === 'checkoutDocuments'
        )
    );
});
