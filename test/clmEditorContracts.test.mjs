import assert from 'node:assert/strict';
import test from 'node:test';

import {
    evaluateClmPredicate,
    getClmContractFields,
    getUnsetClmConditionalProperties,
    isClmContractFieldVisible,
} from '../src/utils/clmEditorContracts.js';
import { activityFieldManifest } from '../src/components/NodeSettingsPanel/InputData.js';
import capture from '../src/clm-editor-contracts.capture.json' with { type: 'json' };

test('authenticated designer contracts expose every captured activity property', () => {
    const emailFields = getClmContractFields('SendEmailActivity');
    assert.ok(emailFields.some((field) => field.path === 'data.cc.value'));
    assert.equal(
        emailFields.find((field) => field.path === 'data.body.value')
            .config.type,
        'RichText'
    );
});

test('SpringCM predicates compare wrapped values and support grouped OR rules', () => {
    const node = {
        data: {
            addCustomAction: { type: 'Bool', value: true },
            cclink: { type: 'String', value: 'cc' },
        },
    };
    assert.equal(
        evaluateClmPredicate(
            {
                customEqObject: {
                    addCustomAction: { type: 'Bool', value: true },
                },
            },
            node
        ),
        true
    );
    assert.equal(
        isClmContractFieldVisible(node, [
            {
                or: [
                    {
                        customEqObject: {
                            cclink: { type: 'String', value: 'cc' },
                        },
                    },
                    {
                        customObjectValueExists: { cc: '' },
                    },
                ],
            },
        ]),
        true
    );
});

test('SpringCM predicates distinguish wrapper types and support not-equal rules', () => {
    const node = {
        data: {
            action: { type: 'String', value: 'copy' },
            assigneeType: {
                type: 'Expression',
                value: 'user',
            },
        },
    };
    assert.equal(
        evaluateClmPredicate(
            {
                customNotEqObject: {
                    action: { type: 'String', value: 'move' },
                },
            },
            node
        ),
        true
    );
    assert.equal(
        evaluateClmPredicate(
            {
                customObjectMatchesTypeAndValue: {
                    assigneeType: {
                        type: 'String',
                        value: 'user',
                    },
                },
            },
            node
        ),
        false
    );
});

test('settings manifest covers every authenticated configuration field without fabricating action-button values', () => {
    for (const [activityName, activity] of Object.entries(
        capture.activities
    )) {
        const properties = new Set(
            (activityFieldManifest[activityName] || []).map((field) =>
                field.path.replace(/^data\./, '').split('.')[0]
            )
        );
        for (const [property, contract] of Object.entries(activity.props || {})) {
            if (contract.type === 'springcm-link' && (contract.hrefSource || contract.actionSource)) {
                assert.equal(properties.has(property), false, `${activityName}.${property} is a presentation action`);
                continue;
            }
            assert.ok(
                properties.has(property),
                `${activityName}.${property}`
            );
        }
    }
});

test('dynamic dropdowns without captured choices expose their stored value without fabricating options', () => {
    const fields = getClmContractFields('HttpClientActivity');
    const connection = fields.find(field => field.path === 'data.connectionName.value');
    assert.equal(connection.config.type, 'ReadOnly');
    assert.equal(connection.config.choices, undefined);
    assert.equal(connection.config.control.expression, true);
    assert.equal(fields.find(field => field.path === 'data.connectionMethod.value').config.type, 'Choice');
});

test('conditional unsets react only to changed SpringCM dependencies', () => {
    const node = {
        data: {
            activityName: 'RoutingActivity',
            addCustomAction: { type: 'Bool', value: false },
            customActionButtonLabel: {
                type: 'String',
                value: 'stale',
            },
        },
    };
    assert.ok(
        getUnsetClmConditionalProperties(
            node,
            new Set(['addCustomAction'])
        ).includes('customActionButtonLabel')
    );
    assert.deepEqual(
        getUnsetClmConditionalProperties(
            node,
            new Set(['unrelated'])
        ),
        []
    );
});
