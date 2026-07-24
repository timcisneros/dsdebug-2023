import assert from 'node:assert/strict';
import test from 'node:test';

import { displayNameMapping } from '../src/components/NodeSettingsPanel/InputData.js';
import {
    chooserFields,
    existingVariableFields,
    expressionFields,
    outputVariableFields,
} from '../src/components/NodeSettingsPanel/FieldControls.js';

const getField = (activityName, property) =>
    displayNameMapping[activityName].find(
        (field) => field.path.split('.')[1] === property
    );

test('chooser controls are declared by activity and property', () => {
    assert.equal(
        getField('CopyMoveDocumentActivity', 'sourceDocument').config
            .control.chooserKind,
        'document'
    );
    assert.deepEqual(
        getField('CopyMoveDocumentActivity', 'sourceDocument').config
            .control.sources,
        ['path', 'variable', 'specific']
    );
    assert.equal(
        getField('ApproveDocumentsActivity', 'assignedWorkerPools')
            .config.control.chooserKind,
        'taskGroup'
    );
});

test('compound SpringCM controls do not use generic chooser editors', () => {
    assert.equal(
        getField(
            'ReviewAndSendForSignatureActivity',
            'esignatureRecipients'
        ).config.control.kind,
        'esignatureRecipients'
    );
    assert.equal(
        getField('WorkflowActivity', 'workflow').config.control.kind,
        'childWorkflow'
    );
    assert.equal(
        getField('FillFormActivity', 'formId').config.control.kind,
        'tenantCatalog'
    );
    assert.equal(
        getField('SalesforceEtlActivity', 'docLauncherForm').config
            .control.chooserKind,
        'docLauncherForm'
    );
    assert.equal(
        getField('SalesforceEtlActivity', 'docLauncherForm').config
            .serialization.schemaType,
        'DocLauncherForm'
    );
    assert.equal(
        getField(
            'ReviewAndSendForSignatureActivity',
            'esignatureTemplates'
        ).config.control.kind,
        'tenantCatalog'
    );
    const webService = getField(
        'WebServiceActivity',
        'webServiceDetails'
    );
    assert.equal(webService.config.control.kind, 'webServiceDetails');
    assert.equal(
        webService.config.serialization.schemaType,
        'WebServiceDetail'
    );
});

test('official collection and timeout modals use structured editors', () => {
    const timeout = getField(
        'ApproveDocumentsActivity',
        'timeout'
    );
    assert.equal(timeout.config.type, 'Structured');
    assert.equal(timeout.config.kind, 'Timers');
    assert.equal(
        displayNameMapping.ApproveDocumentsActivity.some(
            (field) =>
                field.path.startsWith(
                    'data.timeout.value.*.'
                )
        ),
        false
    );

    const outputs = getField('WorkflowActivity', 'outputs');
    assert.equal(outputs.config.type, 'Structured');
    assert.equal(outputs.config.kind, 'Outputs');

    const options = getField('RoutingActivity', 'options');
    assert.equal(options.config.type, 'Structured');
    assert.equal(options.config.kind, 'StringCollection');
});

test('signature document mode controls the matching required field', () => {
    const field = getField(
        'ReviewAndSendForSignatureActivity',
        'esignatureDocuments'
    );

    assert.equal(field.config.displayName, 'DS Templates');
    assert.equal(field.config.required, true);
    assert.deepEqual(field.config.dependsOn, {
        path: 'data.useDSTemplates',
        value: 'esignatureDocuments',
    });
});

test('authenticated designer contracts verify editor and schema behavior', () => {
    const field = getField(
        'SalesforceEtlActivity',
        'docLauncherForm'
    );

    assert.equal(
        field.config.evidence.behavior.source,
        'authenticated-designer-contract'
    );
    assert.equal(field.config.evidence.behavior.verified, true);
    assert.equal(field.config.evidence.verified, true);
    assert.equal(field.config.evidence.schemaVerified, true);
});

test('all existing-variable fields resolve to explicit filtered controls', () => {
    for (const [activityName, properties] of Object.entries(
        existingVariableFields
    )) {
        for (const property of Object.keys(properties)) {
            const field = getField(activityName, property);
            assert.ok(field, `${activityName}.${property}`);
            assert.equal(
                field.config.control.kind,
                'existingVariable',
                `${activityName}.${property}`
            );
            assert.ok(
                field.config.control.variableTypes.length > 0,
                `${activityName}.${property} types`
            );
        }
    }
});

test('all declared chooser fields resolve to a field descriptor', () => {
    for (const [activityName, properties] of Object.entries(
        chooserFields
    )) {
        for (const property of Object.keys(properties)) {
            assert.ok(
                getField(activityName, property),
                `${activityName}.${property}`
            );
        }
    }
});

test('all declared output-variable fields resolve to an explicit control', () => {
    for (const [activityName, properties] of Object.entries(
        outputVariableFields
    )) {
        for (const property of Object.keys(properties)) {
            const field = getField(activityName, property);
            assert.ok(field, `${activityName}.${property}`);
            assert.equal(
                field.config.control.kind,
                'outputVariable',
                `${activityName}.${property}`
            );
        }
    }
});

test('all declared expression fields resolve to explicit expression support', () => {
    for (const [activityName, properties] of Object.entries(
        expressionFields
    )) {
        for (const property of properties) {
            const field = getField(activityName, property);
            assert.ok(field, `${activityName}.${property}`);
            assert.equal(
                field.config.control.expression,
                true,
                `${activityName}.${property}`
            );
        }
    }
});

test('every field has control, serialization, and evidence metadata', () => {
    for (const [activityName, fields] of Object.entries(
        displayNameMapping
    )) {
        for (const field of fields) {
            assert.equal(
                typeof field.config.control?.kind,
                'string',
                `${activityName}.${field.path} control`
            );
            assert.equal(
                typeof field.config.serialization?.schemaType,
                'string',
                `${activityName}.${field.path} serialization`
            );
            assert.equal(
                typeof field.config.evidence?.source,
                'string',
                `${activityName}.${field.path} evidence`
            );
            assert.equal(
                typeof field.config.evidence?.schemaSource,
                'string',
                `${activityName}.${field.path} schema evidence`
            );
            assert.ok(
                ['one', 'many'].includes(
                    field.config.serialization?.cardinality
                ),
                `${activityName}.${field.path} cardinality`
            );
        }
    }
});

test('optional schemas come from explicit configuration or control contracts', () => {
    for (const [activityName, fields] of Object.entries(
        displayNameMapping
    )) {
        for (const field of fields) {
            if (field.config.serialization.presence !== 'optional') {
                continue;
            }
            assert.ok(
                [
                    'explicit-config',
                    'control-contract',
                    'authenticated-designer-contract',
                ].includes(
                    field.config.evidence.schemaSource
                ),
                `${activityName}.${field.path}`
            );
        }
    }
});

test('variable fields never fall back to the legacy ambiguous editor', () => {
    for (const [activityName, fields] of Object.entries(
        displayNameMapping
    )) {
        for (const field of fields) {
            if (field.config.type !== 'Variable') continue;
            assert.notEqual(
                field.config.control.kind,
                'variable',
                `${activityName}.${field.path}`
            );
        }
    }
});

test('chooser fields never fall back to an unimplemented generic control', () => {
    for (const [activityName, fields] of Object.entries(
        displayNameMapping
    )) {
        for (const field of fields) {
            if (field.config.control.kind !== 'chooser') continue;
            assert.equal(
                field.config.control.implemented,
                true,
                `${activityName}.${field.path}`
            );
        }
    }
});

test('tenant catalog controls retain their serialized wrapper type', () => {
    for (const [activityName, fields] of Object.entries(
        displayNameMapping
    )) {
        for (const field of fields) {
            if (field.config.control.kind !== 'tenantCatalog') {
                continue;
            }
            assert.equal(
                field.config.control.schemaType,
                field.config.serialization.schemaType,
                `${activityName}.${field.path}`
            );
        }
    }
});

test('fresh-step array wrappers retain their SpringCM cardinality', () => {
    assert.equal(
        getField('CopyMoveDocumentActivity', 'sourceDocument').config
            .serialization.cardinality,
        'many'
    );
    assert.equal(
        getField('CreateFolderActivity', 'newFolder').config
            .serialization.cardinality,
        'one'
    );
});

test('export-observed group frame color uses a native color control', () => {
    const field = getField('GroupBoxActivity', 'color');
    assert.equal(field.config.type, 'Color');
    assert.equal(field.config.control.kind, 'color');
    assert.equal(field.config.schemaType, 'String');
});
