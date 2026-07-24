import assert from 'node:assert/strict';
import test from 'node:test';

import {
    browserCatalogs,
    normalizeBrowserCatalogRows,
} from '../src/server/clmBrowserCatalog.js';

test('authenticated browser catalogs expose only verified designer arrays', () => {
    assert.deepEqual(Object.keys(browserCatalogs).sort(), [
        'docLauncherForm',
        'document',
        'documentAttribute',
        'esignatureTemplate',
        'folder',
        'form',
        'group',
        'metadataField',
        'metadataGroup',
        'participant',
        'taskGroup',
        'workflow',
        'workflowVariable',
    ]);
});

test('browser people and task-group catalogs preserve official chooser shapes', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows('participant', [
            {
                Uid: 'user-id',
                Label: 'Test User',
                Type: 'super-admin',
                EntityType: 'UserAccount',
            },
            {
                Uid: 'contact-id',
                Label: 'External Reviewer',
                Type: 'contact',
                EntityType: 'Contact',
            },
            {
                Uid: 'group-id',
                Label: 'Legal',
                Type: 'security-group',
                EntityType: 'SecurityGroup',
            },
        ]),
        [
            {
                label: 'Test User',
                reference: {
                    type: 'User',
                    value: { type: 'Guid', value: 'user-id' },
                },
            },
            {
                label: 'External Reviewer',
                reference: {
                    type: 'Contact',
                    value: {
                        type: 'Guid',
                        value: 'contact-id',
                    },
                },
            },
            {
                label: 'Legal',
                reference: {
                    type: 'Group',
                    value: { type: 'Guid', value: 'group-id' },
                },
            },
        ]
    );
    assert.deepEqual(
        normalizeBrowserCatalogRows('group', [
            { Uid: 'group-id', Label: 'Legal' },
        ]),
        [
            {
                label: 'Legal',
                reference: { type: 'Guid', value: 'group-id' },
            },
        ]
    );
    assert.deepEqual(
        normalizeBrowserCatalogRows('taskGroup', [
            { Uid: 'pool-id', Name: 'Contract Review' },
        ]),
        [
            {
                label: 'Contract Review',
                reference: { type: 'Guid', value: 'pool-id' },
            },
        ]
    );
});

test('browser metadata fields use the official MetadataField object', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows('metadataField', [
            {
                Label: 'Effective Date',
                Name: 'EffectiveDate',
                GroupName: 'AgreementAttributes',
                SetName: null,
            },
        ]),
        [
            {
                label: 'Effective Date',
                reference: {
                    type: 'MetadataField',
                    value: [
                        {
                            type: 'Object',
                            value: {
                                name: 'EffectiveDate',
                                groupName:
                                    'AgreementAttributes',
                                setName: null,
                            },
                        },
                    ],
                },
            },
        ]
    );
});

test('browser node catalogs preserve official Guid selections', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows('document', [
            { Uid: 'document-id', Label: 'Agreement.pdf', Type: 2 },
        ]),
        [
            {
                label: 'Agreement.pdf',
                reference: {
                    type: 'Guid',
                    value: 'document-id',
                },
            },
        ]
    );
    assert.deepEqual(
        normalizeBrowserCatalogRows('folder', [
            { Uid: 'folder-id', Label: 'Agreements', Type: 1 },
        ]),
        [
            {
                label: 'Agreements',
                reference: {
                    type: 'Guid',
                    value: 'folder-id',
                },
            },
        ]
    );
});

test('browser document-attribute rows use the official selection shape', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows('documentAttribute', [
            {
                Label: 'Effective Date',
                Name: 'EffectiveDate',
                GroupName: 'Agreement Attributes',
                SourceType: 1,
                MetadataType: 1,
            },
        ]),
        [
            {
                label: 'Effective Date',
                reference: {
                    type: 'CustomAttributes',
                    value: {
                        name: 'EffectiveDate',
                        groupName: 'Agreement Attributes',
                        fieldType: 'Field',
                    },
                    options: {
                        valueConstraint: 'Optional',
                    },
                },
            },
        ]
    );
});

test('browser e-signature templates use the official nested ID reference', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows('esignatureTemplate', [
            { Id: 'template-id', Name: 'Mutual NDA' },
        ]),
        [
            {
                label: 'Mutual NDA',
                reference: {
                    type: 'ESignatureTemplate',
                    value: {
                        type: 'Id',
                        value: {
                            type: 'String',
                            value: 'template-id',
                        },
                    },
                },
            },
        ]
    );
});

test('browser form rows become exact GUID references', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows(
            'form',
            [
                { Uid: 'one', Name: 'Contract Intake' },
                { Uid: 'two', Name: 'Employee Onboarding' },
            ],
            'contract'
        ),
        [
            {
                label: 'Contract Intake',
                reference: { type: 'Guid', value: 'one' },
            },
        ]
    );
});

test('browser Doc Launcher rows become exact GUID references', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows('docLauncherForm', [
            { Uid: 'launcher', Name: 'Salesforce Form' },
        ]),
        [
            {
                label: 'Salesforce Form',
                reference: {
                    type: 'Guid',
                    value: 'launcher',
                },
            },
        ]
    );
});

test('browser metadata groups use their delocalized names', () => {
    assert.deepEqual(
        normalizeBrowserCatalogRows('metadataGroup', [
            {
                Uid: 'ignored-by-serialization',
                Name: 'Agreement Attributes',
                DelocalizedName: 'AgreementAttributes',
            },
        ]),
        [
            {
                label: 'Agreement Attributes',
                reference: {
                    type: 'String',
                    value: 'AgreementAttributes',
                },
            },
        ]
    );
});
