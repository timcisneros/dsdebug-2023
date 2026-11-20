import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-loop-effects-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import { buildVariableTraceIndex as buildPending, traceVariable } from '../src/utils/variableTrace.js';

const run = revision => fixture.runs.find(r => r.revision === revision);
const workflow = (r, steps = r.steps.filter(s => s.activityName === 'ForLoopActivity')) => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity',
        definedVariables: { type: 'Variable', value: structuredClone(r.declarations) } },
    ...steps.map(s => ({ id: s.id, type: 'springcm.Step', activityName: s.activityName,
        name: { type: 'String', value: s.name }, ...structuredClone(s.input) })),
] });
const references = (index, r, name, path) => index.references.filter(ref =>
    ref.id === r.steps.find(s => s.name === name).id && ref.path.startsWith(path));

test('number-loop limits use observed text evaluation rather than treating typed literal text as a variable', () => {
    const r = run('1.24'), data = workflow(r), before = structuredClone(data), index = buildVariableTraceIndex(data);
    for (const name of ['number-loop-6 qualified limit', 'number-loop-7 uppercase qualified limit', 'number-loop-8 merge limit']) {
        const refs = references(index, r, name, 'loopMax');
        assert.equal(refs.length, 1, name); assert.equal(refs[0].variable, 'Max', name); assert.equal(refs[0].access, 'read');
    }
    for (const name of ['number-loop-5 bare limit', 'number-loop-9 typed limit'])
        assert.deepEqual(references(index, r, name, 'loopMax'), [], name);
    assert.equal(index.variables.some(v => v.name === 'MAX'), false);
    assert.deepEqual(data, before);
});

test('number-loop bindings resolve full collection keys and native names, preserving stored spelling', () => {
    const r = run('1.24'), data = workflow(r), index = buildVariableTraceIndex(data);
    const dotted = references(index, r, 'number-loop-11 dotted counter', 'loopVariable');
    assert.equal(dotted.length, 1); assert.equal(dotted[0].variable, 'Counter.WithDot'); assert.equal(dotted[0].targetKind, 'key');
    const cased = references(index, r, 'number-loop-10 counter casing', 'loopVariable');
    assert.equal(cased[0].variable, 'CounterCase'); assert.equal(cased[0].sourceValue, 'COUNTERCASE');
    assert.equal(references(index, r, 'number-loop-12 prefixed counter', 'loopVariable')[0].variable, 'Variable.CounterPrefixed');
    const pending = buildPending(data);
    assert.equal(pending.references.length, 0); assert.ok(pending.diagnostics.some(d => d.code === 'name-matching-pending'));
    assert.equal(traceVariable(index, 'Counter', { path: 'Counter.WithDot' }).references.some(ref => ref.id === dotted[0].id), false);
});

test('typed number-loop limits retain qualified and merge lookups without inventing numeric or bare-name variables', () => {
    const r = run('1.25'), index = buildVariableTraceIndex(workflow(r));
    for (const name of ['number-loop-1 qualified typed limit', 'number-loop-4 string qualified limit', 'number-loop-6 typed merge limit', 'number-loop-7 xml typed limit']) {
        const refs = references(index, r, name, 'loopMax');
        assert.equal(refs.length, 1, name); assert.equal(refs[0].variable, 'Max'); assert.equal(refs[0].access, 'read');
    }
    for (const name of ['number-loop-0 exact typed limit', 'number-loop-2 numeric typed limit', 'number-loop-3 string typed limit', 'number-loop-5 string numeric limit'])
        assert.deepEqual(references(index, r, name, 'loopMax'), [], name);
});

test('encoded and Unicode counter selections keep their full identity without promising a runtime update', () => {
    const r = run('1.25'), index = buildVariableTraceIndex(workflow(r));
    for (const [name, target] of [
        ['number-loop-10 counter full qualified key', 'Variable.CounterFull'],
        ['number-loop-11 counter entity', 'Eé'], ['number-loop-12 counter unicode', 'é'],
        ['number-loop-13 counter case ignored character', 'CounterSoft'],
    ]) {
        const [ref] = references(index, r, name, 'loopVariable');
        assert.equal(ref.variable, target, name); assert.equal(ref.access, 'unknown'); assert.equal(ref.assignment, undefined);
    }
    const snapshots = new Map(r.observedVariableSnapshots.map(v => [v.name, v.value]));
    assert.equal(snapshots.get('Variable.CounterFull'), '0'); assert.equal(snapshots.get('CounterFull'), '1');
    assert.equal(traceVariable(index, 'Variable.CounterFull', { access: 'write' }).references.length, 0);
    assert.ok(index.diagnostics.some(d => d.path === 'loopVariable.value.value' && /target.*resolved/i.test(d.message)));
});

test('iterator edits are configured targets, without projecting writes to the source or claiming successful execution', () => {
    const r = run('1.23'), index = buildVariableTraceIndex(workflow(r, r.steps.filter(s => s.activityName !== 'LogActivity')));
    const trace = traceVariable(index, 'Row', { access: 'write' });
    assert.equal(trace.references.length, 2); assert.deepEqual(trace.references.map(ref => ref.value), ['Row.Row.Value', 'Row']);
    for (const ref of trace.references) assert.equal(traceVariable(index, 'Payload', { access: 'write' }).references.some(r => r.id === ref.id), false);
    assert.ok(r.steps.some(s => s.name === 'Replace current row' && s.output === 'Failure'));
    assert.equal(traceVariable(index, 'Row').variable.value, undefined);
});

test('observed counter formats, dynamic selections and literal entity names remain distinct', () => {
    const r = run('1.26'), index = buildVariableTraceIndex(workflow(r));
    for (const type of ['String', 'Number', 'Date', 'User', 'Xml', 'Iterator', 'IdList']) {
        const step = r.steps.find(s => s.activityName === 'ForLoopActivity' && s.name.endsWith(` ${type} counter`));
        assert.equal(step.output, 'Step');
        const [ref] = references(index, r, step.name, 'loopVariable');
        assert.equal(ref.variable, 'Counter' + type); assert.equal(ref.access, 'unknown');
    }
    for (const type of ['Content', 'System']) {
        const step = r.steps.find(s => s.name.endsWith(` ${type} counter`));
        assert.equal(step.output, 'Failure');
        assert.deepEqual(references(index, r, step.name, 'loopVariable'), []);
        assert.ok(index.diagnostics.some(d => d.id === step.id && d.code === 'unsupported-loop-counter'));
    }
    const [dynamic] = references(index, r, 'number-loop-0 computed counter', 'loopVariable');
    assert.equal(dynamic.variable, 'Max'); assert.equal(dynamic.access, 'read');
    assert.ok(index.diagnostics.some(d => d.code === 'dynamic-loop-counter'));
    assert.equal(traceVariable(index, '2').summary.references, 0);
    for (const name of ['number-loop-10 direct string counter', 'number-loop-11 direct number counter'])
        assert.equal(references(index, r, name, 'loopVariable')[0].source, 'field');
    assert.equal(references(index, r, 'number-loop-12 entity literal counter', 'loopVariable')[0].variable, 'E&#233;');
    assert.equal(references(index, r, 'number-loop-13 raw entity counter', 'loopVariable')[0].variable, 'Eé');
    assert.deepEqual(r.observedVariableSnapshots.find(v => v.name === 'E&#233;'), { name: 'E&#233;', type: 'Number', value: '1' });
    assert.equal(r.observedVariableSnapshots.some(v => v.name === 'Eé'), false);
    for (const name of ['number-loop-15 typed user limit', 'number-loop-16 typed content limit', 'number-loop-17 direct number limit'])
        assert.equal(references(index, r, name, 'loopMax')[0].variable, 'Max');
    assert.deepEqual(references(index, r, 'number-loop-14 typed xml bare limit', 'loopMax'), []);
});

test('unsupported loop formats remain inspectable while expressions keep their established source references', () => {
    const data = workflow(run('1.24'), []);
    const step = (id, fields) => ({ id, type: 'springcm.Step', activityName: 'ForLoopActivity', ...fields });
    data.cells.push(
        step('unsupported', { loopVariable: { type: 'Variable', value: [{ type: 'Number', value: 'Counter' }] },
            loopMax: { type: 'Variable', value: { type: 'FutureType', value: 'Max' } } }),
        step('expressions', { loopVariable: { type: 'Expression', value: { code: 'return GetVariableValue("Counter");' } },
            loopMax: { type: 'Expression', value: { code: 'return GetVariableValue("Max");' } } }),
    );
    const before = structuredClone(data), index = buildVariableTraceIndex(data);
    assert.equal(index.references.some(ref => ref.id === 'unsupported'), false);
    assert.deepEqual(index.diagnostics.filter(d => d.id === 'unsupported').map(d => d.code), ['unsupported-loop-counter', 'unsupported-loop-limit']);
    assert.equal(traceVariable(index, 'Counter').references[0].access, 'unknown');
    assert.equal(traceVariable(index, 'Max').references[0].access, 'read');
    assert.deepEqual(data, before);
});
