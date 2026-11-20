import assert from 'node:assert/strict';
import test from 'node:test';
import predicates from './fixtures/clm-field-predicates.json' with { type: 'json' };
import visibility from './fixtures/clm-field-visibility.json' with { type: 'json' };
import defaults from './fixtures/clm-field-defaults.json' with { type: 'json' };
import normalization from './fixtures/clm-selector-normalization.json' with { type: 'json' };
import { evaluateClmPredicate, getClmActivityContract, isClmContractFieldVisible } from '../src/utils/clmEditorContracts.js';
import { evaluateClmPredicateWithLookup, unknownClmValue } from '../src/utils/clmPredicates.js';
import { getTraceFieldContracts } from '../src/utils/clmTraceContracts.js';
import { buildVariableTraceIndex } from '../src/utils/variableTrace.js';

test('field predicates match all captured live CLM Inspector results without changing stored selectors', () => {
    for (const sample of predicates.cases) {
        const fields = structuredClone(sample.fields);
        const node = { data: fields };
        assert.equal(evaluateClmPredicate(sample.rule, node), sample.expected, sample.name);
        assert.equal(isClmContractFieldVisible(node, [sample.rule]), sample.expected, sample.name);
        assert.deepEqual(fields, sample.fields, sample.name);
    }
});

test('trace fields and reference counts match live CLM visibility and unsets on detached cells', () => {
    for (const sample of visibility.cases) {
        const cell = { id: 'sample', type: 'springcm.Step', activityName: sample.activityName,
            name: { type: 'String', value: sample.name }, ...structuredClone(sample.fields) };
        const before = structuredClone(cell);
        const contract = getTraceFieldContracts(cell);
        for (const property of Object.keys(sample.fields)) assert.equal(contract(property).active,
            sample.visible[property], `${sample.name}.${property}`);
        const data = { cells: [{ id: 'start', type: 'springcm.Circle', activityName: 'StartActivity',
            definedVariables: { value: [{ type: 'String', value: { name: 'A', displayType: 'Text' } }] } }, cell] };
        const index = buildVariableTraceIndex(data);
        const expectedPaths = Object.entries(sample.fields).filter(([property, field]) =>
            field.type === 'Variable' && sample.visible[property] && Object.hasOwn(sample.remaining, property)).map(([property]) => property);
        assert.deepEqual(index.references.filter(ref => ref.value === 'A').map(ref => ref.path.split('.')[0]).sort(),
            expectedPaths.sort(), sample.name);
        assert.ok(index.references.every(ref => ref.access === 'read'), sample.name);
        assert.deepEqual(cell, before, sample.name);
    }
});

test('catalog defaults used by trace predicates preserve the live control type, value and member order', () => {
    for (const sample of defaults.cases) {
        const contract = getClmActivityContract(sample.activityName).props[sample.property];
        assert.equal(JSON.stringify({ type: contract.valueType, value: contract.defaultPropertyValue }),
            JSON.stringify(sample.actual), `${sample.activityName}.${sample.property}`);
    }
});

test('selector normalization does not restore references cleared by CLM dependent controls', () => {
    for (const sample of normalization.cases) {
        assert.equal(sample.error, undefined, sample.name);
        const cell = { id: 'sample', type: 'springcm.Step', activityName: sample.activityName,
            [sample.property]: structuredClone(sample.stored), [sample.target]: structuredClone(sample.originalTarget) };
        const before = structuredClone(cell);
        const index = buildVariableTraceIndex({ cells: [cell] });
        const actualSelection = sample.targetValue?.value;
        const retained = actualSelection?.value === sample.traceName || Array.isArray(actualSelection) &&
            actualSelection.some(item => item.type === 'Variable' && item.value?.value === sample.traceName);
        const references = index.references.filter(ref => ref.value === sample.traceName);
        assert.equal(references.length, retained ? 1 : 0, sample.name);
        assert.ok(references.every(ref => ref.access === 'read'), sample.name);
        assert.deepEqual(cell, before, sample.name);
    }
});

test('unrecognized predicates stay unresolved and do not force unproven read/write directions', () => {
    assert.equal(evaluateClmPredicate({ futureOperator: { driver: true } }, { data: { driver: true } }), null);
    const known = { customObjectValueExists: { driver: '' } };
    assert.equal(evaluateClmPredicateWithLookup(known, () => unknownClmValue), null);
    assert.equal(evaluateClmPredicateWithLookup({ and: [known, { not: { customObjectValueExists: { absent: '' } } }] },
        property => property === 'driver' ? unknownClmValue : undefined), null);
    const cyclic = {};
    cyclic.value = cyclic;
    assert.equal(evaluateClmPredicate({ customEqObject: { driver: { value: 'x' } } }, { data: { driver: cyclic } }), null);
});
