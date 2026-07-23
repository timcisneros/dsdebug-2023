import assert from 'node:assert/strict';
import test from 'node:test';

import { displayNameMapping } from '../src/components/NodeSettingsPanel/InputData.js';
import { stepDataMapping } from '../src/components/SidePanel/Steps/StepData.js';

const fieldsFor = (activityName) => displayNameMapping[activityName] || [];
const fieldAt = (activityName, path) =>
    fieldsFor(activityName).find((field) => field.path === path);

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
    assert.equal(optionalField?.config.schemaType, 'Participant');
    assert.equal(
        stepDataMapping.ApproveDocumentsActivity.type.assignedWorkerPools,
        undefined
    );

    const externalReview =
        stepDataMapping.ReviewAndSendForExternalReviewActivity.type;
    assert.equal(externalReview.stepDescription, undefined);
    assert.equal(externalReview.timeout, undefined);
});
