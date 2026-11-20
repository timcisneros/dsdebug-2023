import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-workflow-variables-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';

const workflow = r => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { value: structuredClone(r.declarations) } },
    ...r.steps.filter(s => s.activityName === 'WorkflowActivity').map(s => ({ id: s.id, type: 'springcm.Step', activityName: s.activityName, ...structuredClone(s.input) })),
] });
const step = (r, c) => r.steps.find(s => s.activityName === 'WorkflowActivity' && s.name === c.id + ' ' + c.name);
const refs = (index, r, c) => index.references.filter(ref => ref.id === step(r, c).id && ref.path.startsWith('variables.'));
const received = (r, c) => {
    const children = r.children.filter(ch => ch.parentStepId === step(r, c).id);
    assert.equal(children.length, 1); assert.equal(children[0].revisionUid, r.childRevisionUid);
    return children[0].logs.find(l => l.name === 'Child transferred variable controls').messages[0].split('|')
        .filter(s => s.endsWith(':True')).map(s => s.startsWith('token:') ? 'Token' : r.childObservationKeys.keys[Number(s.split(':')[0])]);
};

test('child variable collections resolve full keys and native names independently of kickoff decoding', () => {
    const r = fixture.runs[0], data = workflow(r), before = structuredClone(data), index = buildVariableTraceIndex(data);
    const supported = r.cases.filter(c => {
        const n = Number(c.id.split('-').at(-1)); return n < 14 || (n >= 18 && n <= 22) || n === 24;
    });
    for (const c of supported) {
        const names = received(r, c); assert.equal(names.length, 1, c.name);
        assert.deepEqual(refs(index, r, c).map(ref => [ref.variable, ref.access, ref.targetKind]), [[names[0], 'read', 'key']], c.name);
        assert.equal(refs(index, r, c)[0].path, 'variables.value.0.value');
    }
    assert.equal(new Set(supported.slice(0, 14).map(c => c.selection.value[0].type)).size, 7);
    const entity = r.cases.find(c => c.id === 'workflow-pass-22');
    assert.deepEqual(received(r, entity), ['P&#97;yload']);
    const double = r.cases.find(c => c.id === 'workflow-pass-23');
    assert.deepEqual(received(r, double), []);
    assert.equal(refs(index, r, double)[0].variable, 'P&amp;#97;yload');
    assert.deepEqual(data, before);
    assert.ok(r.steps.filter(s => s.name.startsWith('Verify key') || s.name.startsWith('Entity variable seed'))
        .filter(s => s.activityName === 'LogActivity').every(s => s.messages[0] === 'seeded:True'));
});

test('System/Content collection wrappers cannot manufacture local or system reads', () => {
    for (const r of fixture.runs) {
        const index = buildVariableTraceIndex(workflow(r));
        for (const c of r.cases.filter(c => ['System', 'Content'].includes(c.selection.value[0]?.type))) {
            assert.deepEqual(received(r, c), []); assert.deepEqual(refs(index, r, c), []);
            assert.ok(index.diagnostics.some(d => d.id === step(r, c).id && d.code === 'unsupported-workflow-variable-selection'));
        }
    }
});

test('collection merge tags have positive controls across all seven supported selector types', () => {
    const r = fixture.runs[1], index = buildVariableTraceIndex(workflow(r));
    const cases = r.cases.filter(c => c.name.endsWith('merge tag'));
    assert.equal(cases.length, 7);
    for (const c of cases) {
        assert.deepEqual(received(r, c), ['Payload']);
        assert.deepEqual(refs(index, r, c).map(ref => [ref.variable, ref.access]), [['Selector', 'read']]);
        assert.ok(index.diagnostics.some(d => d.id === step(r, c).id && d.code === 'dynamic-workflow-variables'));
    }
    const encoded = r.cases.find(c => c.name === 'Encoded tag');
    assert.deepEqual(received(r, encoded), []); assert.deepEqual(refs(index, r, encoded), []);
});

test('qualified collection text does not borrow kickoff evaluation or invent prefixed destinations', () => {
    for (const r of fixture.runs) {
        const index = buildVariableTraceIndex(workflow(r));
        for (const c of r.cases.filter(c => /^(Variable|XmlVariables|System|Content)\./i.test(c.selection.value[0]?.value || ''))) {
            assert.deepEqual(refs(index, r, c), []);
            assert.ok(index.diagnostics.some(d => d.id === step(r, c).id && d.code === 'unsupported-workflow-variable-selection'));
        }
    }
    const r = fixture.runs[1]; assert.equal(r.invocationFailures.length, 7);
    for (const failed of r.invocationFailures) {
        assert.equal(failed.output, 'Failure');
        assert.equal(r.children.some(c => c.parentStepId === failed.parentStepId), false);
        assert.ok(failed.messages.some(s => s.startsWith('Action failed')));
    }
});

test('unsupported collection shapes and expressions retain locations without guessed targets', () => {
    const data = workflow(fixture.runs[0]); data.cells = data.cells.slice(0, 2); const cell = data.cells[1];
    for (const selection of [{ type: 'Variable', value: { type: 'String', value: 'Token' } }, { type: 'String', value: 'Token' }]) {
        cell.variables = selection; const index = buildVariableTraceIndex(data);
        assert.deepEqual(index.references, []); assert.ok(index.diagnostics.some(d => d.code === 'unsupported-workflow-variable-selection'));
    }
    cell.variables = { type: 'Expression', value: { code: 'return GetVariableValue("Token");', additionalCode: '' } };
    let index = buildVariableTraceIndex(data);
    assert.deepEqual(index.references.map(ref => [ref.variable, ref.access]), [['Token', 'unknown']]);
    assert.ok(index.diagnostics.some(d => d.code === 'dynamic-workflow-variables'));
    cell.variables = { type: 'Variable', value: [{ type: 'Xml', value: 'Payload.Child', extra: { type: 'Variable', value: { type: 'String', value: 'Token' } } }] };
    index = buildVariableTraceIndex(data);
    assert.deepEqual(index.references.map(ref => [ref.variable, ref.access]), [['Payload.Child', 'read'], ['Token', 'unknown']]);
});
