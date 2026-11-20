import assert from 'node:assert/strict';
import test from 'node:test';

import {
    applyNodeFieldChange,
    coerceFieldInputValue,
    createExpressionValue,
    createFieldDraft,
    getNodeFieldCommandCandidates,
    getSerializedField,
    replaceSerializedField,
    resolveNodeFieldConfig,
    synchronizeConditionalFields,
    updateConfiguredField,
} from '../src/utils/fieldConfiguration.js';
import { createImportedFieldConfig } from '../src/utils/importedFieldConfiguration.js';

const optionalField = {
    pathParts: ['data', 'assignedWorkerPools', 'value'],
    config: { schemaType: 'WorkerPool' },
};

test('viewing field configuration does not hydrate a node', () => {
    const node = { id: 'approval', data: { activityName: 'ApproveDocumentsActivity' } };
    const snapshot = structuredClone(node);

    assert.equal(node.data.assignedWorkerPools, undefined);
    assert.deepEqual(node, snapshot);
});

test('editing an absent optional field appends its exact typed wrapper', () => {
    const node = { id: 'approval', data: { activityName: 'ApproveDocumentsActivity' } };
    const value = [{ type: 'Guid', value: 'pool-id' }];
    const updated = updateConfiguredField(node, optionalField, value);

    assert.deepEqual(updated.data.assignedWorkerPools, {
        type: 'WorkerPool',
        value,
    });
    assert.equal(node.data.assignedWorkerPools, undefined);
});

test('wait-for-signature modes use SpringCM wrapper transitions', () => {
    const documentMode = {
        data: {
            activityName: 'WaitForSignatureActivity',
            waitType: { type: 'String', value: 'document' },
            sender: { type: 'Participant', value: [] },
            document: { type: 'Document', value: [] },
        },
    };
    const envelopeMode = synchronizeConditionalFields(
        {
            ...documentMode,
            data: {
                ...documentMode.data,
                waitType: { type: 'String', value: 'envelopeId' },
            },
        },
        new Set(['waitType'])
    );

    assert.equal(envelopeMode.data.sender, undefined);
    assert.equal(envelopeMode.data.document, undefined);
    assert.deepEqual(envelopeMode.data.envelopeId, {
        type: 'Variable',
    });

    const restoredDocumentMode = synchronizeConditionalFields(
        {
            ...envelopeMode,
            data: {
                ...envelopeMode.data,
                waitType: { type: 'String', value: 'document' },
            },
        },
        new Set(['waitType'])
    );
    assert.equal(restoredDocumentMode.data.envelopeId, undefined);
    assert.deepEqual(restoredDocumentMode.data.sender, {
        type: 'Participant',
        value: [],
    });
    assert.deepEqual(restoredDocumentMode.data.document, {
        type: 'Document',
        value: [],
    });
});

test('confirmed conditional controls append and remove their exact wrappers', () => {
    const choice = {
        data: {
            activityName: 'ChoiceActivity',
            compareVersion: { type: 'Bool', value: true },
            addCustomAction: { type: 'Bool', value: true },
        },
    };
    const enabled = synchronizeConditionalFields(
        choice,
        new Set(['compareVersion', 'addCustomAction'])
    );
    assert.deepEqual(enabled.data.compareType, {
        type: 'String',
        value: 'Previous',
    });
    assert.deepEqual(enabled.data.customActionButtonMode, {
        type: 'String',
        value: 'NewWindow',
    });

    const disabled = synchronizeConditionalFields(
        {
            ...enabled,
            data: {
                ...enabled.data,
                compareVersion: { type: 'Bool', value: false },
                addCustomAction: { type: 'Bool', value: false },
            },
        },
        new Set(['compareVersion', 'addCustomAction'])
    );
    assert.equal(disabled.data.compareType, undefined);
    assert.equal(disabled.data.customActionButtonLabel, undefined);
    assert.equal(disabled.data.customActionButtonURL, undefined);
    assert.equal(disabled.data.customActionButtonMode, undefined);

    const copied = synchronizeConditionalFields(
        {
            data: {
                activityName: 'CopyMoveDocumentActivity',
                action: { type: 'String', value: 'copy' },
            },
        },
        new Set(['action'])
    );
    assert.deepEqual(copied.data.includeAttributes, {
        type: 'Bool',
        value: false,
    });
    assert.deepEqual(copied.data.saveAsPdf, {
        type: 'Bool',
        value: false,
    });

    const newComparisonDocument = synchronizeConditionalFields(
        {
            data: {
                activityName: 'CompareDocumentVersionsActivity',
                resultDocumentTypeProperty: {
                    type: 'String',
                    value: 'New Document',
                },
            },
        },
        new Set(['resultDocumentTypeProperty'])
    );
    assert.deepEqual(
        newComparisonDocument.data.resultDocumentNameProperty,
        { type: 'String', value: '' }
    );
    assert.deepEqual(
        newComparisonDocument.data.resultDocumentFolderProperty,
        { type: 'Folder', value: [] }
    );
});

test('editing an imported field preserves its existing wrapper and siblings', () => {
    const node = {
        id: 'approval',
        data: {
            activityName: 'ApproveDocumentsActivity',
            assignedWorkerPools: {
                type: 'ImportedWorkerPoolType',
                value: [{ type: 'Guid', value: 'old-id' }],
                extension: { source: 'import' },
            },
        },
    };
    const value = [{ type: 'Guid', value: 'new-id' }];
    const updated = updateConfiguredField(node, optionalField, value);

    assert.equal(
        updated.data.assignedWorkerPools.type,
        'ImportedWorkerPoolType'
    );
    assert.deepEqual(updated.data.assignedWorkerPools.extension, {
        source: 'import',
    });
    assert.deepEqual(updated.data.assignedWorkerPools.value, value);
});

test('drafts use an optional field wrapper only when the property is absent', () => {
    const absentNode = { data: {} };
    assert.deepEqual(
        createFieldDraft(
            absentNode,
            optionalField.pathParts,
            [],
            'WorkerPool'
        ),
        [
            'data.assignedWorkerPools',
            { type: 'WorkerPool', value: [] },
        ]
    );

    const configuredNode = {
        data: {
            assignedWorkerPools: {
                type: 'ImportedWorkerPoolType',
                value: [],
            },
        },
    };
    assert.deepEqual(
        createFieldDraft(
            configuredNode,
            optionalField.pathParts,
            [{ type: 'Guid', value: 'pool-id' }],
            'WorkerPool'
        ),
        [
            'data.assignedWorkerPools.value',
            [{ type: 'Guid', value: 'pool-id' }],
        ]
    );
});

test('numeric controls preserve the value type required by their wrapper', () => {
    assert.equal(
        coerceFieldInputValue('25', {
            type: 'Number',
            schemaType: 'Number',
        }),
        25
    );
    assert.equal(
        coerceFieldInputValue('25', {
            type: 'Number',
            schemaType: 'String',
        }),
        '25'
    );
    assert.equal(
        coerceFieldInputValue('25px', {
            type: 'Number',
            schemaType: 'Number',
        }, 10),
        10
    );
});

test('expression mode replaces only the configured field wrapper', () => {
    const node = {
        data: {
            name: { type: 'String', value: 'Create folder' },
            newFolder: { type: 'String', value: 'Contracts' },
        },
    };
    const field = {
        pathParts: ['data', 'newFolder', 'value'],
    };
    const expression = createExpressionValue();
    const updated = replaceSerializedField(
        node,
        field,
        'Expression',
        expression
    );

    assert.deepEqual(getSerializedField(updated, field), {
        type: 'Expression',
        value: expression,
    });
    assert.deepEqual(updated.data.name, node.data.name);
    assert.deepEqual(node.data.newFolder, {
        type: 'String',
        value: 'Contracts',
    });
});

test('resolves configured fields by property or full path', () => {
    const fields = [
        {
            path: 'data.newFolder.value',
            pathParts: ['data', 'newFolder', 'value'],
        },
        {
            path: 'data.data.value',
            pathParts: ['data', 'data', 'value'],
        },
        {
            path: 'data.value.value',
            pathParts: ['data', 'value', 'value'],
        },
    ];

    assert.equal(
        resolveNodeFieldConfig(fields, 'newFolder').value,
        fields[0]
    );
    assert.equal(
        resolveNodeFieldConfig(fields, 'newFolder.value').value,
        fields[0]
    );
    assert.equal(
        resolveNodeFieldConfig(fields, 'data.newFolder.value').value,
        fields[0]
    );
    assert.equal(resolveNodeFieldConfig(fields, 'data.value').value, fields[1]);
    assert.match(
        resolveNodeFieldConfig(fields, 'missing').error,
        /not configured/
    );
});

test('resolves case-sensitive imported field keys by exact spelling', () => {
    const wrapper = { type: 'String', value: 'example' };
    const fields = ['CustomField', 'customField'].map((property) =>
        createImportedFieldConfig(property, wrapper)
    );

    assert.equal(resolveNodeFieldConfig(fields, 'CustomField.value').value, fields[0]);
    assert.equal(resolveNodeFieldConfig(fields, 'customField.value').value, fields[1]);
    assert.equal(resolveNodeFieldConfig(fields, 'DATA.CustomField.value').value, fields[0]);
    assert.match(resolveNodeFieldConfig(fields, 'CUSTOMFIELD.value').error, /ambiguous/);
});

test('schema-backed field changes create optional wrappers and switch modes', () => {
    const field = {
        path: 'data.newFolder.value',
        pathParts: ['data', 'newFolder', 'value'],
        config: {
            control: { expression: true },
            schemaType: 'String',
            serialization: { presence: 'optional' },
        },
    };
    const node = { id: 'folder', data: { activityName: 'CreateFolderActivity' } };

    const literal = applyNodeFieldChange({
        field,
        mode: 'set',
        node,
        rawValue: '"Contracts"',
    });
    assert.deepEqual(literal.value.data.newFolder, {
        type: 'String',
        value: 'Contracts',
    });

    const expression = applyNodeFieldChange({
        field,
        mode: 'expression',
        node: literal.value,
        rawValue: '{"code":"return Name;","returnType":"System.String"}',
    });
    assert.deepEqual(expression.value.data.newFolder, {
        type: 'Expression',
        value: {
            code: 'return Name;',
            returnType: 'System.String',
            additionalCode: '',
        },
    });

    const restored = applyNodeFieldChange({
        field,
        mode: 'set',
        node: expression.value,
        rawValue: '"Archive"',
    });
    assert.deepEqual(restored.value.data.newFolder, {
        type: 'String',
        value: 'Archive',
    });

    const revisedExpression = applyNodeFieldChange({
        field,
        mode: 'expression',
        node: expression.value,
        rawValue: '{"code":"return OtherName;"}',
    });
    assert.deepEqual(revisedExpression.value.data.newFolder.value, {
        code: 'return OtherName;',
        returnType: 'System.String',
        additionalCode: '',
    });
});

test('field changes reject invalid expressions and safely unset only optional fields', () => {
    const optionalField = {
        path: 'data.description.value',
        pathParts: ['data', 'description', 'value'],
        config: {
            control: { expression: false },
            schemaType: 'String',
            serialization: { presence: 'optional' },
        },
    };
    const node = {
        data: {
            description: { type: 'String', value: 'Old' },
            name: { type: 'String', value: 'Required' },
        },
    };

    assert.match(
        applyNodeFieldChange({
            field: optionalField,
            mode: 'expression',
            node,
            rawValue: '{"code":"return 1;"}',
        }).error,
        /does not support/
    );
    assert.equal(
        applyNodeFieldChange({
            field: { ...optionalField, config: { ...optionalField.config, control: { expression: true } } },
            mode: 'expression',
            node,
            rawValue: '{"returnType":"System.String"}',
        }).ok,
        false
    );
    assert.match(
        applyNodeFieldChange({
            field: {
                ...optionalField,
                config: {
                    ...optionalField.config,
                    control: { expression: true },
                },
            },
            mode: 'expression',
            node,
            rawValue:
                '{"code":"return 1;","additionalCode":false}',
        }).error,
        /must be strings/
    );

    const unset = applyNodeFieldChange({
        field: optionalField,
        mode: 'unset',
        node,
    });
    assert.equal(unset.ok, true);
    assert.equal(unset.value.data.description, undefined);
    assert.equal(unset.value.data.name, node.data.name);

    const alreadyUnset = applyNodeFieldChange({
        field: optionalField,
        mode: 'unset',
        node: unset.value,
    });
    assert.equal(alreadyUnset.unchanged, true);
    assert.equal(alreadyUnset.value, unset.value);

    assert.match(
        applyNodeFieldChange({
            field: {
                ...optionalField,
                config: {
                    ...optionalField.config,
                    serialization: { presence: 'baseline' },
                },
            },
            mode: 'unset',
            node,
        }).error,
        /Only optional/
    );
});

test('field changes reject nested configurations that cannot create a wrapper safely', () => {
    const result = applyNodeFieldChange({
        field: {
            path: 'data.items.value.*.name',
            pathParts: ['data', 'items', 'value', '*', 'name'],
            config: {
                schemaType: 'String',
                serialization: { presence: 'optional' },
            },
        },
        mode: 'set',
        node: { data: {} },
        rawValue: '"name"',
    });

    assert.match(result.error, /top-level serialized field/);
});

test('field changes enforce primitive schemas and collection cardinality', () => {
    const node = { data: {} };
    const createField = (schemaType, cardinality = 'one') => ({
        path: 'data.configured.value',
        pathParts: ['data', 'configured', 'value'],
        config: {
            schemaType,
            serialization: { cardinality, presence: 'optional' },
        },
    });

    assert.match(
        applyNodeFieldChange({
            field: createField('Number'),
            mode: 'set',
            node,
            rawValue: '"25"',
        }).error,
        /JSON number/
    );
    assert.equal(
        applyNodeFieldChange({
            field: createField('Bool'),
            mode: 'set',
            node,
            rawValue: 'true',
        }).ok,
        true
    );
    assert.match(
        applyNodeFieldChange({
            field: createField('Variable', 'many'),
            mode: 'set',
            node,
            rawValue: '{}',
        }).error,
        /JSON array/
    );
});

test('field command completion respects mode capabilities', () => {
    const node = {
        data: {
            literal: { type: 'String', value: 'value' },
            importedExpression: {
                type: 'Expression',
                value: createExpressionValue(),
            },
        },
    };
    const fields = [
        {
            path: 'data.literal.value',
            pathParts: ['data', 'literal', 'value'],
            config: {
                control: { expression: true },
                schemaType: 'String',
                serialization: { presence: 'optional' },
            },
        },
        {
            path: 'data.importedExpression.value',
            pathParts: ['data', 'importedExpression', 'value'],
            config: {
                schemaType: 'Expression',
                serialization: { presence: 'imported' },
            },
        },
    ];

    assert.deepEqual(
        getNodeFieldCommandCandidates({ fields, mode: 'set', node }),
        ['literal.value']
    );
    assert.deepEqual(
        getNodeFieldCommandCandidates({
            fields,
            mode: 'expression',
            node,
        }),
        ['literal.value', 'importedExpression.value']
    );
    assert.deepEqual(
        getNodeFieldCommandCandidates({ fields, mode: 'unset', node }),
        ['literal.value']
    );
});
