import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-parent-update-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';

const run = fixture.runs[0];
const data = () => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { value: structuredClone(run.childDeclarations) } },
    ...run.cases.map(c => structuredClone(c.step)),
] });
const refs = (index, c) => index.references.filter(ref => ref.id === c.stepId);

test('parent update Content inputs use full keys while XML/Iterator/IdList inputs use XML paths', () => {
    const workflow = data(), before = structuredClone(workflow), index = buildVariableTraceIndex(workflow);
    for (const n of [9, 11, 13, 18]) {
        const c = run.cases[n]; assert.equal(c.output, 'Updated');
        assert.equal(c.result.value, n === 18 ? 'CHILD_XML' : 'BASE_XML');
        assert.deepEqual(refs(index, c).map(ref => [ref.variable, ref.access, ref.targetKind]), [['Payload', 'read', 'path']]);
    }
    const c = run.cases[17]; assert.match(c.result.value, /KEY_ROOT_MARKER/);
    assert.deepEqual(refs(index, c).map(ref => [ref.variable, ref.access, ref.targetKind]), [['Payload.Root.Marker', 'read', 'key']]);
    assert.deepEqual(data(), before); assert.deepEqual(workflow, before);
    assert.ok(index.references.every(ref => ref.access === 'read'));
    for (const c of run.cases) for (const ref of refs(index, c)) assert.deepEqual(ref.parentTarget,
        { variable: c.target, workflow: 'DSDebug Parity Reference Paths' });
});

test('parent input matching preserves native casing and nested entity text', () => {
    const index = buildVariableTraceIndex(data());
    for (const n of [0, 2, 4, 6, 16, 21]) {
        const c = run.cases[n]; assert.equal(c.result.value, 'PARENT_TOKEN');
        assert.deepEqual(refs(index, c).map(ref => [ref.variable, ref.access]), [['Token', 'read']]);
    }
    assert.equal(refs(index, run.cases[21])[0].sourceValue, 'TOKEN');
    assert.equal(run.cases[22].result.value, 'ENTITY_XML');
    assert.equal(refs(index, run.cases[22])[0].variable, 'P&#97;yload');
    assert.equal(refs(index, run.cases[23])[0].variable, 'P&amp;#97;yload');
    const system = run.cases[14]; assert.deepEqual(system.result, { nonempty: true, equalsLocalToken: false });
    assert.equal(refs(index, system)[0].namespace, 'System'); assert.notEqual(refs(index, system)[0].variable, 'Token');
});

test('parent qualified String text, merge tags and expressions retain proven source reads', () => {
    const index = buildVariableTraceIndex(data());
    const literal = run.cases[24]; assert.equal(literal.result.value, 'Token'); assert.deepEqual(refs(index, literal), []);
    for (const n of [25, 26, 27, 28]) {
        const c = run.cases[n]; assert.equal(c.output, 'Updated');
        assert.equal(c.result.value, n === 27 ? 'Variable.PARENT_TOKEN' : 'PARENT_TOKEN');
        assert.deepEqual(refs(index, c).map(ref => [ref.variable, ref.access]), [['Token', 'read']]);
    }
});

test('unsuccessful parent input controls do not certify guessed reads or collapse XML and scalar storage', () => {
    const index = buildVariableTraceIndex(data());
    for (const n of [1, 3, 5, 7, 8, 10, 12, 15, 19, 20]) {
        const c = run.cases[n]; assert.equal(c.result.value, 'UNSET');
        assert.deepEqual(refs(index, c), [], c.name);
        assert.ok(index.diagnostics.some(d => d.id === c.stepId && d.code === 'unsupported-parent-update-input'), c.name);
    }
});

test('unverified parent input formats stay unresolved, metadata stays unknown, and plain literals need no notes', () => {
    const workflow = data(); workflow.cells = workflow.cells.slice(0, 2); const row = workflow.cells[1].variableUpdates.value[0];
    for (const input of [{ type: 'Variable', value: { type: 'FutureSelector', value: 'Token' } },
        { type: 'String', value: '&lt;%#Variable.Token%&gt;' }, { type: 'Variable', value: { type: 'Xml', value: '<%#Variable.Token%>' } }]) {
        row.variableValue = input; const index = buildVariableTraceIndex(workflow);
        assert.deepEqual(index.references, []); assert.ok(index.diagnostics.some(d => d.code === 'unsupported-parent-update-input'));
    }
    row.variableValue = { type: 'Number', value: 42 };
    let index = buildVariableTraceIndex(workflow); assert.deepEqual(index.references, []); assert.deepEqual(index.diagnostics, []);
    row.variableValue = { type: 'String', value: 'Variable.Token', extra: { type: 'Variable', value: { type: 'String', value: 'Selector' } } };
    index = buildVariableTraceIndex(workflow);
    assert.deepEqual(index.references.map(ref => [ref.variable, ref.access]), [['Token', 'read'], ['Selector', 'unknown']]);
});
