import assert from 'node:assert/strict';
import test from 'node:test';
import capturedPanels from '../clm-hydrated-steps.capture.json' with { type: 'json' };
import freshSteps from '../clm-fresh-steps.capture.json' with { type: 'json' };
import visibility from './fixtures/clm-field-visibility.json' with { type: 'json' };
import {
    getNodeFieldConfigs,
    getVisibleFieldConfigs,
    groupVisibleFields,
    hydrateSelectedNodeFields,
} from '../src/components/NodeSettingsPanel/fieldPresentation.js';
import { getClmActivityContract } from '../src/utils/clmEditorContracts.js';
import { replaceSerializedField, synchronizeConditionalFields } from '../src/utils/fieldConfiguration.js';

const propertyOf = (field) => field.pathParts[1];

test('panel visibility and field order match named controls in the captured DocuSign panels', () => {
    for (const [activityName, { model, controls }] of Object.entries(capturedPanels.activities)) {
        const contract = getClmActivityContract(activityName);
        if (!contract) continue;
        const node = hydrateSelectedNodeFields({ data: model });
        const known = new Set([...Object.keys(contract.props), ...getNodeFieldConfigs(node).map(propertyOf)]);
        const captured = [...new Set(controls.map(({ name }) => name).filter((name) => known.has(name)))];
        const groups = groupVisibleFields(activityName, getVisibleFieldConfigs(node));
        const displayed = [...new Set(groups.flatMap(({ fields }) => fields.map(propertyOf)))];
        assert.deepEqual(displayed.filter((property) => captured.includes(property)), captured, activityName);
    }
});

test('panel visibility matches captured selector scenarios without changing imported fields', () => {
    for (const { name, activityName, fields, visible } of visibility.cases) {
        const cell = { ...freshSteps.activities[activityName], activityName, ...structuredClone(fields) };
        const original = structuredClone(cell);
        const panel = getVisibleFieldConfigs(hydrateSelectedNodeFields({ data: cell }));
        const properties = new Set(panel.map(propertyOf));
        for (const [property, expected] of Object.entries(visible)) {
            assert.equal(properties.has(property), expected, `${name}: ${property}`);
        }
        assert.deepEqual(cell, original, name);
    }
});

test('editing the text source clears its dependent configuration but unrelated edits keep imported values', () => {
    const sample = visibility.cases.find(({ name }) => name === 'stale transformation cascade');
    const cell = { activityName: sample.activityName, ...structuredClone(sample.fields) };
    const node = { data: cell };
    assert.equal(synchronizeConditionalFields(node, new Set(['stepDescription'])), node);
    const edited = synchronizeConditionalFields(node, new Set(['textSourceType']));
    assert.deepEqual(edited.data, { activityName: sample.activityName, ...sample.remaining });
    assert.deepEqual(cell, { activityName: sample.activityName, ...sample.fields });
});

test('changing a selector wrapper clears fields whose captured rules require the old type', () => {
    const node = { data: {
        activityName: 'CreateFolderActivity',
        inheritLimitedAttributeGroups: { type: 'Bool', value: false },
        limitedAttributeGroups: { type: 'AttributeGroup', value: ['Billing'] },
        stepDescription: { type: 'String', value: 'Keep this description' },
    } };
    const field = { pathParts: ['data', 'inheritLimitedAttributeGroups', 'value'] };
    const value = { code: 'return false;' };
    assert.ok(getVisibleFieldConfigs(node).some((entry) => propertyOf(entry) === 'limitedAttributeGroups'));
    const changed = replaceSerializedField(node, field, 'Expression', value);
    assert.deepEqual(changed.data, {
        activityName: node.data.activityName,
        inheritLimitedAttributeGroups: { type: 'Expression', value },
        stepDescription: node.data.stepDescription,
    });
    assert.ok(Object.hasOwn(node.data, 'limitedAttributeGroups'));
});
