import assert from 'node:assert/strict';
import test from 'node:test';

import {
    activityFieldManifest,
    displayNameMapping,
} from '../src/components/NodeSettingsPanel/InputData.js';
import {
    stepDataMapping,
    stepFieldDefaultMapping,
} from '../src/components/SidePanel/Steps/StepData.js';
import { templateDataMapping } from '../src/components/SidePanel/Steps/templateData.js';

const fieldsFor = (activityName) => displayNameMapping[activityName] || [];
const fieldAt = (activityName, path) =>
    fieldsFor(activityName).find((field) => field.path === path);
const fieldProperty = (field) =>
    field.path?.replace(/^data\./, '').split('.')[0];
const fieldPresence = (activityName, field) =>
    stepDataMapping[activityName]?.type?.[fieldProperty(field)] === undefined
        ? 'optional'
        : 'baseline';

test('CLM agreement fields are configured without changing its step schema', () => {
    const expectedPaths = [
        'data.documents.value',
        'data.partyId.value',
        'data.documentType.value',
        'data.effectiveDate.value',
        'data.expirationDate.value',
        'data.totalContractValue.value',
        'data.requestorName.value',
        'data.parentDocument.value',
        'data.isSigned.value',
    ];

    for (const path of expectedPaths) {
        assert.ok(fieldAt('EditClmAgreementAttributesActivity', path), path);
    }
    assert.equal(
        stepDataMapping.EditClmAgreementAttributesActivity.type.partyId.type,
        'String'
    );
});

test('structured SpringCM fields use their original wrapper types', () => {
    const expectations = [
        ['DecisionActivity', 'data.decisions.value', 'Decisions'],
        ['RuleActivity', 'data.condition.value', 'Condition'],
        ['ChoiceActivity', 'data.outputs.value', 'Outputs'],
        ['HttpClientActivity', 'data.headers.value', 'InputUpdate'],
        [
            'UpdateDocumentMetadataActivity',
            'data.metadata.value',
            'MetadataUpdate',
        ],
        [
            'UpdateVariableActivity',
            'data.variableUpdates.value',
            'VariableUpdate',
        ],
    ];

    for (const [activityName, path, schemaType] of expectations) {
        const field = fieldAt(activityName, path);
        assert.equal(field?.config.type, 'Structured');
        assert.equal(field?.config.schemaType, schemaType);
    }
});

test('optional pane fields declare a wrapper without hydrating StepData', () => {
    const optionalField = fieldAt(
        'ApproveDocumentsActivity',
        'data.assignedWorkerPools.value'
    );
    assert.equal(optionalField?.config.isArray, true);
    assert.equal(optionalField?.config.schemaType, 'WorkerPool');
    assert.equal(
        stepDataMapping.ApproveDocumentsActivity.type.assignedWorkerPools,
        undefined
    );

    const externalReview =
        stepDataMapping.ReviewAndSendForExternalReviewActivity.type;
    assert.equal(externalReview.stepDescription, undefined);
    assert.equal(externalReview.timeout, undefined);
});

test('the field manifest distinguishes fresh-drag and panel-hydrated fields', () => {
    const fields = activityFieldManifest.ApproveDocumentsActivity;
    assert.equal(
        fieldPresence(
            'ApproveDocumentsActivity',
            fields.find((field) => fieldProperty(field) === 'documents')
        ),
        'optional'
    );
    assert.equal(
        stepFieldDefaultMapping.ApproveDocumentsActivity.type.documents.type,
        'Document'
    );
    assert.equal(
        fieldPresence(
            'ApproveDocumentsActivity',
            fields.find(
                (field) =>
                    fieldProperty(field) === 'assignedWorkerPools'
            )
        ),
        'optional'
    );
});

test('baseline field descriptors use their serialized SpringCM wrapper type', () => {
    for (const [activityName, fields] of Object.entries(
        activityFieldManifest
    )) {
        const step = stepDataMapping[activityName]?.type;
        if (!step) continue;

        for (const field of fields) {
            const serializedField = step[fieldProperty(field)];
            if (
                !serializedField ||
                typeof serializedField !== 'object' ||
                typeof serializedField.type !== 'string'
            ) {
                continue;
            }
            assert.equal(
                field.config.schemaType,
                serializedField.type,
                `${activityName}.${fieldProperty(field)}`
            );
        }
    }
});

test('activity field paths are unique', () => {
    for (const [activityName, fields] of Object.entries(
        activityFieldManifest
    )) {
        const paths = fields.map((field) => field.path);
        assert.equal(
            new Set(paths).size,
            paths.length,
            activityName
        );
    }
});

test('every field declares a renderable input type and serialized type', () => {
    for (const [activityName, fields] of Object.entries(
        activityFieldManifest
    )) {
        for (const field of fields) {
            assert.equal(
                typeof field.config.type,
                'string',
                `${activityName}.${fieldProperty(field)} input type`
            );
            assert.equal(
                typeof field.config.schemaType,
                'string',
                `${activityName}.${fieldProperty(field)} serialized type`
            );
        }
    }
});

test('every typed fresh-step property has a pane field descriptor', () => {
    const nonConfigurationProperties = new Set([
        'attrs',
        'icon',
        'size',
        'position',
    ]);

    for (const [activityName, definition] of Object.entries(
        stepDataMapping
    )) {
        const configuredProperties = new Set(
            (activityFieldManifest[activityName] || []).map(
                (field) => fieldProperty(field)
            )
        );
        for (const [property, value] of Object.entries(
            definition.type || {}
        )) {
            if (
                nonConfigurationProperties.has(property) ||
                !value ||
                typeof value !== 'object' ||
                typeof value.type !== 'string'
            ) {
                continue;
            }
            assert.ok(
                configuredProperties.has(property),
                `${activityName}.${property}`
            );
        }
    }
});

test('configured template fields retain the wrapper declared by the pane', () => {
    const knownImportedWrapperVariants = new Set([
        'ApproveDocumentsActivity.assignedUsersInOrder:Bool:String',
        'ApproveDocumentsActivity.checkoutDocuments:Bool:String',
    ]);
    for (const cells of Object.values(templateDataMapping)) {
        for (const cell of cells) {
            const fields = activityFieldManifest[cell.activityName] || [];
            for (const field of fields) {
                if (
                    fieldPresence(cell.activityName, field) ===
                    'baseline'
                ) {
                    continue;
                }
                const property = fieldProperty(field);
                const value = cell[property];
                if (
                    !value ||
                    typeof value !== 'object' ||
                    typeof value.type !== 'string'
                ) {
                    continue;
                }
                if (
                    value.type === 'Expression' &&
                    field.config.control?.expression
                ) {
                    continue;
                }
                if (field.config.schemaType !== value.type) {
                    assert.ok(
                        knownImportedWrapperVariants.has(
                            `${cell.activityName}.${property}:${field.config.schemaType}:${value.type}`
                        ),
                        `${cell.activityName}.${property}`
                    );
                    continue;
                }
                assert.equal(
                    field.config.schemaType,
                    value.type,
                    `${cell.activityName}.${property}`
                );
            }
        }
    }
});
