import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-http-output-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';

const fields = ['responseVariable', 'responseStatusCodeVariable', 'responseHeadersXmlVariable'];
const marker = { responseVariable: 'bodyInPaths', responseStatusCodeVariable: 'statusInPaths', responseHeadersXmlVariable: 'headerInPaths' };
const run = revision => fixture.runs.find(r => r.revision === revision);
const workflow = r => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { value: structuredClone(r.declarations) } },
    ...r.steps.filter(s => s.activityName === 'HttpClientActivity').map(s => ({ id: s.id, type: 'springcm.Step', activityName: s.activityName, name: { type: 'String', value: s.name }, ...structuredClone(s.input) })),
] });
const step = (r, c) => r.steps.find(s => s.activityName === 'HttpClientActivity' && s.name === c.id + ' ' + c.name);
const refs = (index, s, field) => index.references.filter(r => r.id === s.id && r.path.startsWith(field + '.'));
const populated = (r, c, field) => r.targetIdentities.variables.filter(v => c.fields[field].candidates.includes(v.name) && v[marker[field]].length);
const computed = (c, field) => c.fields?.[field]?.computed ?? c.computed;
const location = (c, field) => field + (c.fields[field].selection.type === 'Variable' ? '.value.value'
    : c.fields[field].selection.type === 'Expression' ? '.value.code' : '.value');

test('HTTP outputs match observed full keys and native names across all nine selector types', () => {
    let checked = 0;
    for (const r of fixture.runs.filter(r => r.revision !== '1.54')) {
        const data = workflow(r), before = structuredClone(data), index = buildVariableTraceIndex(data);
        for (const c of r.cases.filter(c => !c.encodedTag)) for (const field of fields) {
            if (computed(c, field) || c.fields[field].selection.type === 'Expression') continue;
            const observed = populated(r, c, field); if (!observed.length) continue;
            assert.equal(observed.length, 1, r.revision + ' ' + c.name + ' ' + field);
            const found = refs(index, step(r, c), field);
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [[observed[0].name, 'write']], r.revision + ' ' + c.name + ' ' + field);
            assert.equal(found[0].namespace, 'Variable'); assert.equal(found[0].targetKind, 'key');
            assert.equal(found[0].path, location(c, field)); checked++;
        }
        assert.deepEqual(data, before);
    }
    assert.ok(checked >= 180, `Verified ${checked} populated static destinations`);
});

test('HTTP status and header outputs preserve their different prefix extraction rules', () => {
    const r = run('1.56'), c = r.cases.find(c => c.id === 'http-format-14'), s = step(r, c), index = buildVariableTraceIndex(workflow(r));
    assert.equal(refs(index, s, 'responseStatusCodeVariable')[0].variable, 'XmlVariables.Code9');
    assert.equal(refs(index, s, 'responseHeadersXmlVariable')[0].variable, 'Headers9');
    const repeated = run('1.57'), x = repeated.cases.find(c => c.id === 'http-format-41'), xi = buildVariableTraceIndex(workflow(repeated));
    assert.equal(refs(xi, step(repeated, x), 'responseVariable')[0].variable, 'XmlVariables.Response9');
    assert.equal(refs(xi, step(repeated, x), 'responseHeadersXmlVariable')[0].variable, 'Headers9');
});

test('HTTP dotted output keys do not take ownership of similarly named XML paths', () => {
    for (const revision of ['1.57', '1.58']) {
        const r = run(revision), index = buildVariableTraceIndex(workflow(r));
        for (const c of r.cases.filter(c => c.dotted)) for (const field of fields) {
            if (!populated(r, c, field).length) continue;
            const [reference] = refs(index, step(r, c), field);
            assert.equal(reference.variable, c.fields[field].target + '.Root.Slot');
            const base = r.targetIdentities.variables.find(v => v.name === c.fields[field].target);
            assert.deepEqual(base.controlInPaths, [base.name + '.Root.Slot']);
        }
    }
});

test('computed HTTP destinations keep verified source reads without fabricating a write target', () => {
    for (const r of fixture.runs) {
        const index = buildVariableTraceIndex(workflow(r));
        for (const c of r.cases) for (const field of fields) {
            if (!computed(c, field)) continue;
            if (!populated(r, c, field).length) continue;
            const s = step(r, c), found = refs(index, s, field);
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [['Target' + c.fields[field].target, 'read']], r.revision + ' ' + c.name + ' ' + field);
            assert.ok(index.diagnostics.some(d => d.id === s.id && d.code === 'dynamic-output-target' && d.path === location(c, field)));
        }
    }
});

test('unverified HTTP output shapes remain inspectable without borrowing generic picker semantics', () => {
    const r = run('1.54'), base = r.steps.find(s => s.activityName === 'HttpClientActivity');
    for (const value of [{ type: 'Number', value: 'Status' },
        { type: 'Variable', value: { type: 'FutureSelector', value: 'Response' } },
        { type: 'Variable', value: [{ type: 'String', value: 'Response' }] }]) {
        const data = workflow(r), cell = data.cells.find(c => c.id === base.id);
        for (const field of fields) cell[field] = structuredClone(value);
        const index = buildVariableTraceIndex(data);
        assert.deepEqual(index.references, []);
        assert.equal(index.diagnostics.length, 3);
        assert.ok(index.diagnostics.every(d => d.code === 'unsupported-http-output-selection'));
    }
});

test('large XML destinations use XML viewer evidence instead of the monitor placeholder', () => {
    const r = run('1.58'), values = r.targetIdentities.variables.filter(v => v.xmlViewer);
    assert.equal(values.length, 29); assert.ok(values.every(v => v.xmlViewer.success && v.xmlViewer.containsMarker));
    const index = buildVariableTraceIndex(workflow(r));
    for (const c of r.cases) {
        const [observed] = populated(r, c, 'responseVariable'); assert.ok(observed, c.name);
        assert.equal(refs(index, step(r, c), 'responseVariable')[0].variable, observed.name);
    }
});

test('HTTP body extraction follows the selector type even when the destination declaration is XML', () => {
    for (const revision of ['1.57', '1.59']) {
        const r = run(revision), c = r.cases.find(c => c.id === 'http-format-41'), index = buildVariableTraceIndex(workflow(r));
        const [reference] = refs(index, step(r, c), 'responseVariable');
        assert.equal(reference.variable, 'XmlVariables.' + c.fields.responseVariable.target);
        assert.equal(Object.hasOwn(reference, 'xmlResultLookup'), false);
    }
});

test('HTTP output expressions retain verified reads and unresolved returned targets', () => {
    const r = run('1.69'), c = r.cases.find(c => c.expression), s = step(r, c);
    const index = buildVariableTraceIndex(workflow(r));
    for (const field of fields) {
        assert.equal(populated(r, c, field).length, 1);
        const [reference] = refs(index, s, field);
        assert.equal(reference.variable, 'Target' + c.fields[field].target);
        assert.equal(reference.access, 'read'); assert.equal(reference.path, field + '.value.code');
        assert.equal(reference.assignment, undefined);
    }
    assert.equal(index.diagnostics.filter(d => d.id === s.id && d.code === 'dynamic-output-target').length, 3);
});

test('direct HTTP body text stays unresolved while direct status and headers follow their own extraction', () => {
    const r = run('1.54'), data = workflow(r), cell = data.cells.find(c => c.activityName === 'HttpClientActivity');
    cell.responseVariable = { type: 'String', value: 'Response' };
    const index = buildVariableTraceIndex(data);
    assert.deepEqual(refs(index, cell, 'responseVariable'), []);
    assert.ok(index.diagnostics.some(d => d.code === 'unsupported-http-output-selection' && d.path === 'responseVariable.value'));
    const direct = run('1.69'), c = direct.cases.find(c => c.id === 'http-format-6'), di = buildVariableTraceIndex(workflow(direct));
    assert.equal(refs(di, step(direct, c), 'responseStatusCodeVariable')[0].variable, 'XmlVariables.Code6');
    assert.equal(refs(di, step(direct, c), 'responseHeadersXmlVariable')[0].variable, 'Headers6');
    const dotted = direct.cases.find(c => c.dotted);
    for (const field of fields.slice(1)) {
        const [reference] = refs(di, step(direct, dotted), field);
        assert.equal(reference.variable, dotted.fields[field].target + '.Root.Slot');
        const base = direct.targetIdentities.variables.find(v => v.name === dotted.fields[field].target);
        assert.deepEqual(base.controlInPaths, [base.name + '.Root.Slot']);
    }
});

test('HTTP output tags decode exactly once across all nine selector types', () => {
    const r = run('1.60'), index = buildVariableTraceIndex(workflow(r));
    assert.equal(r.cases.length, 18);
    for (const c of r.cases) for (const field of fields) {
        const [observed] = populated(r, c, field); assert.ok(observed, c.name + ' ' + field);
        const s = step(r, c), found = refs(index, s, field);
        if (c.encodedTag === 1) {
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [['Target' + c.fields[field].target, 'read']]);
            const expected = ['System', 'Content'].includes(c.fields[field].selection.value.type)
                ? c.fields[field].selection.value.type + '.' + c.fields[field].target : c.fields[field].target;
            assert.equal(observed.name, expected);
            assert.ok(index.diagnostics.some(d => d.id === s.id && d.code === 'dynamic-output-target' && d.path.startsWith(field + '.')));
        } else {
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [[observed.name, 'write']]);
            assert.match(observed.name, /&lt;%#Variable\.Target/);
            assert.equal(index.diagnostics.some(d => d.id === s.id && d.path.startsWith(field + '.')), false);
        }
        assert.equal(found[0].path, field + '.value.value');
    }
});
