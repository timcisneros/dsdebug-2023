import assert from 'node:assert/strict';
import test from 'node:test';

import {
    createChooserReference,
    getChooserSource,
} from '../src/utils/springCMChooserValue.js';

test('chooser references use observed SpringCM serialization shapes', () => {
    assert.deepEqual(
        createChooserReference('path', '/Contracts/Agreement.docx'),
        { type: 'String', value: '/Contracts/Agreement.docx' }
    );
    assert.deepEqual(
        createChooserReference('variable', 'Generated_Doc', 'Xml'),
        {
            type: 'Variable',
            value: { type: 'Xml', value: 'Generated_Doc' },
        }
    );
    assert.deepEqual(createChooserReference('user', 'user-id'), {
        type: 'User',
        value: { type: 'Guid', value: 'user-id' },
    });
    assert.deepEqual(
        createChooserReference('contact', 'contact-id'),
        {
            type: 'Contact',
            value: { type: 'Guid', value: 'contact-id' },
        }
    );
    assert.deepEqual(
        createChooserReference('email', 'reviewer@example.com'),
        {
            type: 'Email',
            value: {
                type: 'String',
                value: 'reviewer@example.com',
            },
        }
    );
    assert.deepEqual(createChooserReference('phone', '5550100'), {
        type: 'Phone',
        value: { type: 'Number', value: '5550100' },
    });
    assert.deepEqual(createChooserReference('taskGroup', 'group-id'), {
        type: 'Guid',
        value: 'group-id',
    });
    assert.deepEqual(createChooserReference('default', ''), {
        type: 'Email',
        value: { type: 'String', value: '' },
    });
});

test('chooser source detection preserves imported selection semantics', () => {
    assert.equal(
        getChooserSource(
            {
                type: 'Variable',
                value: { type: 'Xml', value: 'Document' },
            },
            { chooserKind: 'document', sources: ['path', 'variable'] }
        ),
        'variable'
    );
    assert.equal(
        getChooserSource(
            { type: 'UnrecognizedTenantReference', value: {} },
            { chooserKind: 'document', sources: ['path', 'variable'] }
        ),
        'preserved'
    );
    assert.equal(
        getChooserSource(
            { type: 'String', value: 'imported participant value' },
            {
                chooserKind: 'participant',
                sources: ['user', 'group', 'queue', 'variable'],
            }
        ),
        'preserved'
    );
    assert.equal(
        getChooserSource(
            {
                type: 'Email',
                value: { type: 'String', value: '' },
            },
            {
                chooserKind: 'participant',
                sources: ['default', 'user', 'email'],
            }
        ),
        'default'
    );
});
