import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-output-xpath-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import { buildVariableTraceIndex as buildPending, traceVariable } from '../src/utils/variableTrace.js';
import { decodeClmText } from '../src/utils/decodeClmText.js';

const run = revision => fixture.runs.find(r => r.revision === revision);
const workflow = r => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { type: 'Variable', value: structuredClone(r.declarations) } },
    ...r.steps.filter(s => ['DecisionActivity', 'EvaluateXPathActivity'].includes(s.activityName)).map(s => ({ id: s.id,
        type: 'springcm.Diamond', activityName: s.activityName, name: { type: 'String', value: s.name }, ...structuredClone(s.input) })),
] });
const step = (r, n) => r.steps.find(s => ['DecisionActivity', 'EvaluateXPathActivity'].includes(s.activityName) && new RegExp(`^(?:output|xpath-output|xpath-input|xpath-identity|xpath-persistence)-${n} `).test(s.name));
const refs = (index, s, field) => index.references.filter(ref => ref.id === s.id && ref.path.startsWith(field));
const note = (index, s, code) => index.diagnostics.some(d => d.id === s.id && d.code === code);

test('Decision outputs resolve full keys, native names and one entity pass without claiming system writes', () => {
    const r = run('1.33'), data = workflow(r), before = structuredClone(data), index = buildVariableTraceIndex(data);
    for (const [n, name] of [[0, 'Result'], [1, 'Result'], [2, 'Result'], [3, 'é'], [4, 'Result.Child'], [5, 'Result'],
        [6, 'System.Result'], [7, 'Result'], [8, 'Result'], [9, 'Result'], [12, 'Eé'], [13, 'System.Result']]) {
        const [ref] = refs(index, step(r, n), 'outputDecision');
        assert.equal(ref.variable, name, String(n)); assert.equal(ref.access, 'write'); assert.equal(ref.targetKind, 'key');
        assert.equal(ref.namespace, 'Variable'); assert.equal(refs(index, step(r, n), 'outputDecision').length, 1);
    }
    assert.equal(traceVariable(index, 'Result').references.some(ref => ref.id === step(r, 4).id), false);
    assert.deepEqual(data, before);
    const pending = buildPending(data);
    assert.equal(pending.references.length, 0); assert.ok(pending.diagnostics.some(d => d.code === 'name-matching-pending'));
});

test('Decision output prefix handling follows each serialized type, including repeated and case-varied prefixes', () => {
    const r = run('1.39'), index = buildVariableTraceIndex(workflow(r));
    const selected = r.steps.filter(s => s.activityName === 'DecisionActivity'); assert.equal(selected.length, 63);
    for (const s of selected) {
        const history = s.history.map(h => decodeClmText(h).text);
        const observedName = history.map(h => /^Setting variable '([^']+)' to 'MATCH_\d+'$/.exec(h)?.[1]).find(Boolean);
        assert.ok(observedName, s.name);
        const [ref] = refs(index, s, 'outputDecision'); assert.ok(ref, s.name);
        assert.equal(ref.variable.toLowerCase(), observedName.toLowerCase(), s.name);
        assert.equal(ref.access, 'write'); assert.equal(ref.namespace, 'Variable');
    }
});

test('computed Decision output names retain input reads, while expression destinations stay explicitly unresolved', () => {
    for (const [revision, numbers] of [['1.33', [10, 11]], ['1.35', [12, 13, 14]], ['1.38', [4, 6]]]) {
        const r = run(revision), index = buildVariableTraceIndex(workflow(r));
        for (const n of numbers) {
            const s = step(r, n), found = refs(index, s, 'outputDecision');
            assert.deepEqual(found.map(ref => [ref.variable, ref.access]), [['Target', 'read']], s.name);
            assert.ok(note(index, s, 'dynamic-output-target'), s.name);
        }
    }
    const r = run('1.35'), index = buildVariableTraceIndex(workflow(r)), constant = step(r, 11);
    assert.deepEqual(refs(index, constant, 'outputDecision'), []);
    assert.ok(note(index, constant, 'dynamic-output-target'));
});

test('Decision output encoding and qualified destinations do not become extra input reads', () => {
    const formats = run('1.35'), formatIndex = buildVariableTraceIndex(workflow(formats));
    assert.equal(refs(formatIndex, step(formats, 9), 'outputDecision')[0].variable, 'R&#101;sult');
    for (const [n, name] of [[0, 'Result'], [1, 'XmlVariables.Result'], [2, 'Result'], [3, 'System.System.Result'], [8, 'Content.Result']])
        assert.equal(refs(formatIndex, step(formats, n), 'outputDecision')[0].variable, name);
    const r = run('1.38'), index = buildVariableTraceIndex(workflow(r));
    for (const [n, name] of [[0, 'Result'], [1, 'Result'], [2, 'Result'], [3, 'XMLVARIABLES.Variable.Result'],
        [5, '&lt;%#Variable.Target%&gt;'], [7, 'Target']]) {
        assert.deepEqual(refs(index, step(r, n), 'outputDecision').map(ref => [ref.variable, ref.access]), [[name, 'write']]);
    }
    assert.deepEqual(r.observedVariableSnapshots.find(v => v.name === '&lt;%#Variable.Target%&gt;'),
        { name: '&lt;%#Variable.Target%&gt;', type: 'String', value: 'MATCH_5' });
});

test('XPath source names use their own matching and namespace rules', () => {
    const r = run('1.34'), index = buildVariableTraceIndex(workflow(r));
    for (const [n, name] of [[0, 'Payload'], [1, 'Payload'], [2, 'é'], [5, 'Payload'], [6, 'Payload'], [7, 'Payload'], [8, 'Payload']]) {
        assert.deepEqual(refs(index, step(r, n), 'inputXMLVariable').map(ref => [ref.variable, ref.access]), [[name, 'read']]);
    }
    const identity = run('1.36'), identityIndex = buildVariableTraceIndex(workflow(identity));
    for (const n of [10, 11, 12, 13, 14, 15]) {
        const [ref] = refs(identityIndex, step(identity, n), 'inputXMLVariable');
        assert.equal(ref.variable, 'Payload'); assert.equal(ref.namespace, 'XmlVariables'); assert.equal(ref.access, 'read');
    }
    assert.equal(refs(identityIndex, step(identity, 9), 'inputXMLVariable')[0].variable, 'P&#97;yload');
    const source = step(r, 9);
    assert.deepEqual(refs(index, source, 'inputXMLVariable').map(ref => [ref.variable, ref.access]), [['SourceName', 'read']]);
    assert.ok(note(index, source, 'dynamic-xpath-source'));
});

test('XPath text expands verified qualified names and merge tags, but a typed bare name remains literal XPath', () => {
    const r = run('1.34'), index = buildVariableTraceIndex(workflow(r));
    for (const n of [10, 12, 13]) {
        assert.deepEqual(refs(index, step(r, n), 'xPath').map(ref => [ref.variable, ref.access]), [['Path', 'read']]);
    }
    assert.deepEqual(refs(index, step(r, 11), 'xPath'), []);
    assert.equal(refs(index, step(r, 14), 'xPath')[0].value, 'PathXml.Root.Value');
});

test('XPath output destinations do not borrow Decision namespace stripping', () => {
    const r = run('1.37'), index = buildVariableTraceIndex(workflow(r));
    for (const [n, name] of [[0, 'Result'], [1, 'Result'], [2, 'Result.Child'], [6, 'Result'], [7, 'Result'], [8, 'Result'],
        [9, 'R&#101;sult'], [11, 'Result'], [12, 'Result'], [13, 'Result']]) {
        assert.deepEqual(refs(index, step(r, n), 'outputXmlVariable').map(ref => [ref.variable, ref.access]), [[name, 'write']]);
    }
    for (const n of [3, 4, 5]) {
        const s = step(r, n); assert.equal(s.output, 'Failure');
        assert.deepEqual(refs(index, s, 'outputXmlVariable'), []);
        assert.ok(note(index, s, 'unsupported-xpath-selection'));
        assert.equal(index.diagnostics.find(d => d.id === s.id && d.code === 'unsupported-xpath-selection').path,
            'outputXmlVariable.value.value');
    }
    for (const n of [10, 14]) {
        const s = step(r, n);
        assert.deepEqual(refs(index, s, 'outputXmlVariable').map(ref => [ref.variable, ref.access]), [['OutputName', 'read']]);
        assert.ok(note(index, s, 'dynamic-output-target'));
    }
    assert.equal(r.observedVariableSnapshots.find(v => v.name === 'Result.Child').nodes[0].nodes[0].value, 'BASE_VALUE');
    assert.equal(r.observedVariableSnapshots.find(v => v.name === 'Variable.Result').nodes, undefined);
});

test('failed source controls and qualified XPath selections do not invent a proven target', () => {
    const r = run('1.36'), index = buildVariableTraceIndex(workflow(r));
    assert.deepEqual(r.steps.find(s => s.name === 'Verify persisted source controls').messages,
        ['BASE:<Root><Value>BASE_VALUE</Value></Root> | DOTTED:<empty /> | QUALIFIED:<empty /> | NAMESPACE:<empty />']);
    for (const n of [3, 4, 5, 6, 7, 8]) {
        const s = step(r, n); assert.equal(s.output, 'Failure');
        assert.deepEqual(refs(index, s, 'inputXMLVariable'), []);
        assert.ok(note(index, s, 'unsupported-xpath-selection'));
    }
});

test('unrecognized output and XPath formats remain unresolved, including primitive and collection payloads', () => {
    const data = { cells: [
        { id: 'decision', type: 'springcm.Diamond', activityName: 'DecisionActivity', outputDecision: { type: 'Variable', value: [{ type: 'String', value: 'Bogus' }] } },
        { id: 'xpath', type: 'springcm.Step', activityName: 'EvaluateXPathActivity', inputXMLVariable: 'Bogus',
            xPath: { type: 'Variable', value: { type: 'Future', value: 'Bogus' } }, outputXmlVariable: { type: 'Future', value: 'Bogus' } },
    ] };
    const before = structuredClone(data), index = buildVariableTraceIndex(data);
    assert.deepEqual(index.references, []); assert.equal(index.diagnostics.length, 4); assert.deepEqual(data, before);
});

test('persisted XPath controls establish full source keys and preserve expression inputs without guessing their returned names', () => {
    const r = run('1.40'), index = buildVariableTraceIndex(workflow(r));
    assert.deepEqual(r.steps.find(s => s.name === 'Verify persisted source controls').messages,
        ['BASE:<Root><Value>BASE_VALUE</Value></Root> | DOTTED:<Root><Value>DOTTED_VALUE</Value></Root>']);
    for (const n of [0, 1, 2]) {
        const s = step(r, n);
        assert.equal(s.output, 'Match');
        assert.deepEqual(refs(index, s, 'inputXMLVariable').map(ref => [ref.variable, ref.access]), [['Payload.Root', 'read']]);
        assert.deepEqual(r.steps.find(s => s.name === `xpath-persistence-${n} match`).messages,
            ['<Root><Value>DOTTED_VALUE</Value></Root>']);
        assert.equal(traceVariable(index, 'Payload').references.some(ref => ref.id === s.id), false);
    }
    for (const n of [3, 4]) assert.ok(note(index, step(r, n), 'dynamic-xpath-source'));
    assert.deepEqual(refs(index, step(r, 3), 'inputXMLVariable'), []);
    assert.deepEqual(refs(index, step(r, 4), 'inputXMLVariable').map(ref => [ref.variable, ref.access]), [['SourceName', 'read']]);
    for (let n = 5; n < 29; n++) {
        const s = step(r, n), bare = (n - 5) % 3 === 0;
        assert.equal(s.output, bare ? 'No Match' : 'Match', s.name);
        assert.deepEqual(refs(index, s, 'xPath').map(ref => [ref.variable, ref.access]), bare ? [] : [['Path', 'read']], s.name);
    }
    for (let n = 29; n < 33; n++) assert.deepEqual(refs(index, step(r, n), 'outputXmlVariable').map(ref => [ref.variable, ref.access]), [[`PersistOut${n}`, 'write']]);
});
