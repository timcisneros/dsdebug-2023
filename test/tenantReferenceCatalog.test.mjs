import assert from 'node:assert/strict';
import test from 'node:test';

import {
    collectDocumentAttributeItems,
    collectTypedReferenceItems,
    createTenantReference,
    getTenantReferenceLabel,
    isSameTenantReference,
} from '../src/utils/tenantReferenceCatalog.js';

test('document and folder catalogs serialize official Guid references', () => {
    assert.deepEqual(
        createTenantReference('document', {
            Uid: 'document-uid',
        }),
        { type: 'Guid', value: 'document-uid' }
    );
    assert.deepEqual(
        createTenantReference('folder', {
            Uid: 'folder-uid',
        }),
        { type: 'Guid', value: 'folder-uid' }
    );
});

test('participant, security-group, and task-group catalogs serialize official references', () => {
    assert.deepEqual(
        createTenantReference('participant', {
            Uid: 'user-id',
            Type: 'full-subscriber',
        }),
        {
            type: 'User',
            value: { type: 'Guid', value: 'user-id' },
        }
    );
    assert.deepEqual(
        createTenantReference('participant', {
            Uid: 'contact-id',
            Type: 'contact',
        }),
        {
            type: 'Contact',
            value: { type: 'Guid', value: 'contact-id' },
        }
    );
    assert.deepEqual(
        createTenantReference('participant', {
            Uid: 'group-id',
            Type: 'security-group',
        }),
        {
            type: 'Group',
            value: { type: 'Guid', value: 'group-id' },
        }
    );
    assert.deepEqual(
        createTenantReference('group', { Uid: 'group-id' }),
        { type: 'Guid', value: 'group-id' }
    );
    assert.deepEqual(
        createTenantReference('taskGroup', {
            Uid: 'pool-id',
        }),
        { type: 'Guid', value: 'pool-id' }
    );
});

test('metadata field catalogs serialize official object references', () => {
    assert.deepEqual(
        createTenantReference('metadataField', {
            Name: 'EffectiveDate',
            GroupName: 'AgreementAttributes',
            SetName: null,
        }),
        {
            type: 'MetadataField',
            value: [
                {
                    type: 'Object',
                    value: {
                        name: 'EffectiveDate',
                        groupName: 'AgreementAttributes',
                        setName: null,
                    },
                },
            ],
        }
    );
});

test('workflow catalogs serialize official Definition values', () => {
    assert.deepEqual(
        createTenantReference('workflow', {
            Name: 'Child Workflow',
            VersionNumber: 7,
        }),
        { name: 'Child Workflow', version: '7' }
    );
    assert.deepEqual(
        createTenantReference('workflow', {
            Name: 'Child Workflow',
        }),
        { name: 'Child Workflow' }
    );
});

test('parent workflow variables serialize official nested Definition values', () => {
    assert.deepEqual(
        createTenantReference('workflowVariable', {
            Name: 'Parent Workflow',
            VersionNumber: 3,
            VariableName: 'Agreement',
            VariableType: 'Xml',
        }),
        {
            type: 'Definition',
            value: {
                name: 'Parent Workflow',
                version: '3',
                variable: {
                    type: 'Xml',
                    value: 'Agreement',
                },
            },
        }
    );
});

test('tenant catalogs reuse exact imported typed references', () => {
    const form = {
        type: 'Guid',
        value: {
            id: 'form-id',
            name: 'Contract Intake',
        },
    };
    const data = [
        {
            formId: {
                type: 'Form',
                value: [form],
            },
        },
        {
            formId: {
                type: 'Form',
                value: [structuredClone(form)],
            },
        },
    ];

    const items = collectTypedReferenceItems(data, 'Form');
    assert.equal(items.length, 1);
    assert.deepEqual(items[0], form);
    assert.equal(getTenantReferenceLabel(form), 'Contract Intake');
    assert.equal(
        isSameTenantReference(form, structuredClone(form)),
        true
    );
});

test('catalog form selections use the official Form GUID item shape', () => {
    assert.deepEqual(
        createTenantReference('form', {
            Uid: 'form-uid',
            Name: 'Contract Intake',
        }),
        { type: 'Guid', value: 'form-uid' }
    );
});

test('Doc Launcher selections use the official DocLauncherForm GUID item shape', () => {
    assert.deepEqual(
        createTenantReference('docLauncherForm', {
            Uid: 'launcher-form-uid',
            Name: 'Salesforce ETL',
        }),
        { type: 'Guid', value: 'launcher-form-uid' }
    );
});

test('metadata groups serialize their official delocalized name', () => {
    assert.deepEqual(
        createTenantReference('metadataGroup', {
            Uid: 'group-uid',
            DelocalizedName: 'AgreementAttributes',
        }),
        { type: 'String', value: 'AgreementAttributes' }
    );
});

test('e-signature templates serialize the official nested ID shape', () => {
    assert.deepEqual(
        createTenantReference('esignatureTemplate', {
            Id: 'template-id',
            Name: 'Mutual NDA',
        }),
        {
            type: 'ESignatureTemplate',
            value: {
                type: 'Id',
                value: {
                    type: 'String',
                    value: 'template-id',
                },
            },
        }
    );
});

test('verified catalog mappings reject incomplete rows', () => {
    assert.throws(
        () => createTenantReference('form', { Name: 'Missing UID' }),
        /non-empty Uid/
    );
});

test('document attributes preserve source, field, and constraint shape', () => {
    const reference = createTenantReference(
        'documentAttribute',
        {
            Name: 'EffectiveDate',
            GroupName: 'Agreement Attributes',
            SourceType: 2,
            MetadataType: 2,
        }
    );
    assert.deepEqual(reference, {
        type: 'StandardAttributes',
        value: {
            name: 'EffectiveDate',
            groupName: 'Agreement Attributes',
            fieldType: 'Set',
        },
        options: { valueConstraint: 'Optional' },
    });
    assert.deepEqual(
        collectDocumentAttributeItems({
            documentAttributes: {
                type: 'DocumentAttribute',
                value: [
                    {
                        type: 'DocumentAttribute',
                        value: { values: [reference] },
                    },
                ],
            },
        }),
        [reference]
    );
});

test('catalog scans do not infer items from other wrapper types', () => {
    assert.deepEqual(
        collectTypedReferenceItems(
            {
                value: {
                    type: 'Document',
                    value: [{ type: 'String', value: '/Document' }],
                },
            },
            'Form'
        ),
        []
    );
});

test('tenant catalogs preserve single-value imported wrappers', () => {
    const group = {
        type: 'Object',
        value: { name: 'Agreement Attributes' },
    };
    assert.deepEqual(
        collectTypedReferenceItems(
            {
                limitedAttributeGroups: {
                    type: 'MetadataGroup',
                    value: group,
                },
            },
            'MetadataGroup'
        ),
        [group]
    );
});
