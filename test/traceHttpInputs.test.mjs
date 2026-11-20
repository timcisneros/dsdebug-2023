import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-http-input-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';

const run = revision => fixture.runs.find(r => r.revision === revision);
const workflow = r => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { value: structuredClone(r.declarations) } },
    ...r.steps.filter(s => s.activityName === 'HttpClientActivity').map(s => ({ id: s.id, type: 'springcm.Step',
        activityName: s.activityName, name: { type: 'String', value: s.name }, ...structuredClone(s.input) })),
] });
const step = (r, c) => r.steps.find(s => s.activityName === 'HttpClientActivity' && s.name === c.id + ' ' + c.name);
const refs = (index, r, c) => index.references.filter(ref => ref.id === step(r, c).id &&
    (ref.path === c.path || ref.path.startsWith(c.path + '.')));
const observed = (r, c) => {
    const logs = r.steps.filter(s => s.activityName === 'LogActivity' && s.name.startsWith(c.id + ' '));
    assert.equal(logs.length, 1);
    assert.equal(logs[0].messages.length, 1);
    return Object.fromEntries(logs[0].messages[0].split('|').map(pair => pair.split(':')));
};
const sourceLocation = c => c.path + (typeof c.selection === 'string' ? '' : c.selection.type === 'Variable'
    ? '.value.value' : c.selection.type === 'Expression' ? '.value.code' : '.value');

test('HTTP request fields follow evaluated text, including the encoding controls', () => {
    const r = run('1.68'), data = workflow(r), before = structuredClone(data), index = buildVariableTraceIndex(data);
    const covered = new Set();
    for (const c of r.cases.filter(c => !['inputName', 'inputValue'].includes(c.field) && !c.type)) {
        covered.add(c.field);
        const found = refs(index, r, c), result = observed(r, c);
        if (['qualified', 'tag', 'typed-qualified', 'typed-tag', 'expression'].includes(c.form)) {
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [[c.sourceName, 'read']], c.name);
            assert.equal(found[0].path, sourceLocation(c));
            assert.equal(result.code, '200', c.name);
            if (c.field === 'contentEncoding') assert.equal(result.unicode, c.sourceValue === 'us-ascii' ? 'False' : 'True');
            if (c.field === 'responseEncoding') assert.equal(result.body, c.sourceValue === 'utf-16' ? 'False' : 'True');
            if (c.field === 'requestContent') assert.equal(result.body, 'True');
        } else {
            assert.deepEqual(found, [], c.name);
            if (c.field === 'requestContent' && c.form === 'typed-bare') {
                assert.equal(result.body, 'False'); assert.equal(result.literal, 'True');
            }
        }
    }
    assert.equal(covered.size, 6); assert.deepEqual(data, before);
});

test('all nine HTTP body selector types retain text semantics without invented namespace prefixes', () => {
    const r = run('1.68'), index = buildVariableTraceIndex(workflow(r)), covered = new Set();
    for (const c of r.cases.filter(c => c.field === 'requestContent' && c.form.startsWith('typed-') && c.form !== 'typed-literal')) {
        covered.add(c.type || 'String');
        const result = observed(r, c), found = refs(index, r, c);
        assert.equal(result.code, '200');
        if (c.form === 'typed-bare') {
            assert.equal(result.literal, 'True'); assert.equal(result.body, 'False'); assert.deepEqual(found, []);
        } else {
            assert.equal(result.body, 'True'); assert.equal(result.literal, 'False');
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [[c.sourceName, 'read']]);
        }
    }
    assert.equal(covered.size, 9);
    const date = r.cases.find(c => c.form === 'system-date');
    assert.equal(observed(r, date).systemDate, 'False'); assert.deepEqual(refs(index, r, date), []);
});

test('HTTP header names and values trace evaluated primitive strings at their original locations', () => {
    const r = run('1.68'), index = buildVariableTraceIndex(workflow(r));
    for (const c of r.cases.filter(c => ['inputName', 'inputValue'].includes(c.field))) {
        const result = observed(r, c), found = refs(index, r, c);
        if (['qualified', 'tag'].includes(c.form)) {
            assert.equal(result.headerExact, 'True'); assert.equal(result.literal, 'False');
            assert.deepEqual(found.map(ref => [ref.variable, ref.access, ref.path]), [[c.sourceName, 'read', c.path]]);
        } else {
            assert.deepEqual(found, [], c.name);
            if (c.form === 'literal') assert.equal(result.headerExact, 'True');
            else if (c.form === 'bare') assert.equal(result.literal, 'True');
            else {
                assert.equal(result.headerExact, 'False');
                assert.ok(index.diagnostics.some(d => d.id === step(r, c).id && d.path === c.path && d.code === 'unsupported-http-input-selection'));
            }
        }
    }
});

test('unrecognized HTTP input shapes do not inherit reads from selectors or header containers', () => {
    const r = run('1.68'), data = workflow(r), cell = data.cells.find(c => c.activityName === 'HttpClientActivity');
    data.cells = [data.cells[0], cell];
    cell.requestContent = { type: 'Variable', value: { type: 'FutureSelector', value: 'HttpInput0' } };
    cell.headers = { type: 'InputUpdate', value: [
        { type: 'String', value: '<%#Variable.HttpInput0%>' },
        { inputName: 'X-Test', inputValue: 'Variable.HttpInput0', extra: { type: 'Variable', value: { type: 'String', value: 'HttpInput1' } } },
    ] };
    const before = structuredClone(data), index = buildVariableTraceIndex(data);
    assert.deepEqual(index.references.filter(ref => !ref.path.startsWith('response')).map(ref => [ref.variable, ref.access, ref.path]), [
        ['HttpInput0', 'read', 'headers.value.1.inputValue'], ['HttpInput1', 'unknown', 'headers.value.1.extra.value.value'],
    ]);
    assert.deepEqual(index.diagnostics.filter(d => d.code === 'unsupported-http-input-selection').map(d => d.path), [
        'requestContent', 'headers.value.0',
    ]);
    assert.deepEqual(data, before);
});

test('HTTP request text decodes once while nested header text retains its encoded spelling', () => {
    const r = run('1.70'), index = buildVariableTraceIndex(workflow(r));
    assert.equal(r.cases.length, 32);
    for (const c of r.cases) {
        const header = ['inputName', 'inputValue'].includes(c.field), result = observed(r, c), found = refs(index, r, c);
        const expands = !header && c.form.startsWith('encoded-');
        if (expands) {
            assert.equal(result.code, '200');
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [[c.sourceName, 'read']]);
            if (c.field === 'requestContent') assert.equal(result.body, 'True');
            if (c.field === 'contentEncoding') assert.equal(result.unicode, 'False');
            if (c.field === 'responseEncoding') assert.equal(result.body, 'False');
        } else {
            assert.equal(found.some(ref => ref.variable === c.sourceName), false, c.name);
            if (c.form.endsWith('tag')) assert.deepEqual(found, []);
            if (c.field === 'requestContent') assert.equal(result.body, 'False');
            if (header) assert.equal(result.headerExact, 'False');
        }
        assert.ok(found.every(ref => ref.path === sourceLocation(c)));
    }
});

test('qualified HTTP header names resolve literal entity-spelled keys with separately populated controls', () => {
    const r = run('1.71'), index = buildVariableTraceIndex(workflow(r));
    assert.equal(r.cases.length, 4); assert.equal(r.sourceControls.instanceUid, r.instanceUid);
    for (const c of r.cases) {
        const control = r.sourceControls.controls.find(control => control.id === c.id);
        assert.equal(control.sourceMatches, true); assert.equal(control.ordinaryMatches, true);
        assert.equal(observed(r, c).headerExact, 'True');
        assert.deepEqual(refs(index, r, c).map(ref => [ref.variable, ref.access, ref.path]), [[control.sourceName, 'read', c.path]]);
        assert.notEqual(control.sourceName, control.ordinaryName);
    }
});
