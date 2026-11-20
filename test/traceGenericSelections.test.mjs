import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';

const ref = (value, type = 'String') => ({ type: 'Variable', value: { type, value } });
const start = { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { value:
    ['A', 'Target'].map(name => ({ type: 'String', value: { name, displayType: 'Text' } })) } };
const step = (id, activityName, fields) => ({ id, type: 'springcm.Step', activityName, ...fields });

test('generic selectors reject unrecognized formats without assigning a variable or access', () => {
    const data = { cells: [start,
        step('input', 'XmlMergeDocumentActivity', { dataSource: ref('A', 'FutureSelector') }),
        step('output', 'CreateFolderActivity', { outputFolders: ref('A', 'FutureSelector') }),
        step('nested', 'SendEmailActivity', { to: { type: 'Participant', value: [ref('A', 'FutureSelector')] } }),
        step('direct', 'CreateFolderActivity', { outputFolders: { type: 'FutureSelector', value: 'A' } }),
        step('double', 'XmlMergeDocumentActivity', { dataSource: { type: 'Variable', value: ref('A') } }),
    ] };
    const before = structuredClone(data), index = buildVariableTraceIndex(data);
    assert.deepEqual(index.references, []);
    for (const cell of data.cells.slice(1)) assert.ok(index.diagnostics.some(issue => issue.id === cell.id && issue.code === 'unsupported-reference'), cell.id);
    assert.deepEqual(data, before);
});

test('child variable collections retain supported entries and report only populated unsupported entries', () => {
    const index = buildVariableTraceIndex({ cells: [start, step('child', 'WorkflowActivity', { variables: {
        type: 'Variable', value: [{ type: 'String', value: 'A' }, { type: 'FutureSelector', value: 'Target' },
            { type: 'Xml', value: '' }, null, { type: 'Variable', value: { type: 'String', value: 'Target' } }],
    } })] });
    assert.deepEqual(index.references.map(r => [r.variable, r.access, r.path]), [['A', 'read', 'variables.value.0.value']]);
    assert.deepEqual(index.diagnostics.map(r => r.path), ['variables.value.1.value', 'variables.value.4.value']);
});

test('generic computed selectors never invent literal destinations or guess their input reads', () => {
    for (const text of ['<%#Variable.Target%>', '&lt;%#Variable.Target%&gt;', 'prefix-<%#Variable.Target%>', '<%#unfinished']) {
        const data = { cells: [start,
            step('typed-output', 'CreateFolderActivity', { outputFolders: ref(text) }),
            step('direct-output', 'CreateFolderActivity', { outputFolders: { type: 'String', value: text } }),
            step('input', 'XmlMergeDocumentActivity', { dataSource: ref(text) }),
        ] };
        const index = buildVariableTraceIndex(data);
        assert.deepEqual(index.references, [], text);
        assert.equal(index.variables.length, 2);
        assert.equal(index.diagnostics.length, 3);
        assert.deepEqual(index.diagnostics.map(d => d.path), ['outputFolders.value.value', 'outputFolders.value', 'dataSource.value.value']);
    }
});

test('generic expression selectors retain proven C# reads and a separate unresolved target', () => {
    const expression = { type: 'Expression', value: { code: 'return GetVariableValue("A");', additionalCode: '' } };
    const index = buildVariableTraceIndex({ cells: [start,
        step('output', 'CreateFolderActivity', { outputFolders: expression }),
        step('input', 'XmlMergeDocumentActivity', { dataSource: expression }),
    ] });
    assert.deepEqual(index.references.map(r => [r.id, r.variable, r.access]), [['output', 'A', 'read'], ['input', 'A', 'read']]);
    assert.equal(index.diagnostics.filter(d => d.code === 'dynamic-output-target').length, 1);
    assert.equal(index.diagnostics.filter(d => d.code === 'unresolved-variable-selection').length, 1);
    assert.ok(index.diagnostics.every(d => d.path.endsWith('.value.code')));
});
