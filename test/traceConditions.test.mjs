import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-condition-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import { buildVariableTraceIndex as buildPending, traceVariable } from '../src/utils/variableTrace.js';

const run = revision => fixture.runs.find(r => r.revision === revision);
const workflow = r => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { type: 'Variable', value: structuredClone(r.declarations) } },
    ...r.steps.filter(s => ['RuleActivity', 'DecisionActivity'].includes(s.activityName)).map(s => ({ id: s.id,
        type: 'springcm.Diamond', activityName: s.activityName, name: { type: 'String', value: s.name }, ...structuredClone(s.input) })),
] });
const refs = (index, r, name) => index.references.filter(ref => ref.id === r.steps.find(s => s.name === name).id);

test('condition selections use native names without decoding literal entities or changing XML children', () => {
    const r = run('1.27'), data = workflow(r), before = structuredClone(data), index = buildVariableTraceIndex(data);
    for (const [name, variable, value] of [
        ['condition-2 typed uppercase name', 'Token', 'Token'], ['condition-4 typed unicode name', 'é', 'é'],
        ['condition-9 typed uppercase xml root', 'Payload', 'Payload.Root.Value'], ['condition-13 typed uppercase number', 'Max', 'Max'],
    ]) {
        const [ref] = refs(index, r, name); assert.equal(ref.variable, variable, name); assert.equal(ref.value, value); assert.equal(ref.access, 'read');
    }
    assert.equal(refs(index, r, 'condition-3 typed encoded name')[0].variable, 'T&#111;ken');
    assert.equal(refs(index, r, 'condition-16 typed xml lowercase child')[0].value, 'Payload.Root.value');
    assert.deepEqual(data, before);
    const pending = buildPending(data);
    assert.equal(pending.references.length, 0); assert.ok(pending.diagnostics.some(d => d.code === 'name-matching-pending'));
});

test('Rule and Decision retain their different qualified-text behavior', () => {
    for (const [revision, prefix, expected] of [['1.27', 'condition', 0], ['1.29', 'decision', 1]]) {
        const r = run(revision), index = buildVariableTraceIndex(workflow(r));
        for (const [i, suffix, target] of [[5, 'qualified text', 'Token'], [6, 'qualified uppercase text', 'Token'],
            [7, 'qualified xml text', 'Payload'], [18, 'right qualified text', 'Token']]) {
            const references = refs(index, r, `${prefix}-${i} ${suffix}`);
            assert.equal(references.length, expected, `${revision}: ${suffix}`);
            if (expected) assert.equal(references[0].variable, target);
        }
        assert.equal(refs(index, r, `${prefix}-0 literal bare name`).length, 0);
        assert.equal(refs(index, r, `${prefix}-19 merge text`)[0].variable, 'Token');
        const [system] = refs(index, r, `${prefix}-15 typed system local collision`);
        assert.equal(system.namespace, 'System');
        assert.equal(index.variables.find(v => v.name === system.variable).type, 'System');
    }
});

test('Rule literal encoding does not fabricate merge reads, and typed entity names stay literal', () => {
    const r = run('1.28'), index = buildVariableTraceIndex(workflow(r));
    for (const name of ['condition-name-12 literal encoded text', 'condition-name-13 literal encoded merge'])
        assert.deepEqual(refs(index, r, name), []);
    assert.equal(refs(index, r, 'condition-name-2 encoded scalar literal key')[0].variable, 'T&#111;ken');
    assert.equal(refs(index, r, 'condition-name-14 unqualified merge')[0].variable, 'Token');
    const formats = run('1.30'), formatIndex = buildVariableTraceIndex(workflow(formats));
    assert.equal(refs(formatIndex, formats, 'condition-format-11 encoded literal key double')[0].variable, 'T&amp;#111;ken');
    assert.equal(refs(formatIndex, formats, 'condition-format-14 encoded xml root')[0].variable, 'P&#97;yload');
});

test('group operands are ignored while unary right operands retain the reads established by CLM failures', () => {
    const r = run('1.28'), index = buildVariableTraceIndex(workflow(r));
    const nested = refs(index, r, 'condition-name-10 nested group extra operands');
    assert.deepEqual(nested.map(ref => ref.variable), ['Token']);
    for (const name of ['condition-name-7 unary missing right', 'condition-name-8 unary missing xml right']) {
        const step = r.steps.find(s => s.name === name); assert.equal(step.output, 'Failure');
        assert.equal(refs(index, r, name).length, 2);
        assert.ok(refs(index, r, name).every(ref => ref.access === 'read'));
    }
});

test('computed condition selections preserve input reads and leave the resulting target unresolved', () => {
    const r = run('1.30'), index = buildVariableTraceIndex(workflow(r));
    for (const [i, type, source] of [['0', 'Number', 'NumberSelector'], ['1', 'Xml', 'XmlSelector'], ['2', 'Iterator', 'IteratorSelector'],
        ['3', 'IdList', 'IdsSelector'], ['4', 'Date', 'DateSelector'], ['5', 'User', 'ActorSelector']]) {
        const name = `condition-format-${i} computed ${type}`, step = r.steps.find(s => s.name === name), references = refs(index, r, name);
        assert.equal(step.output, 'True'); assert.equal(references.length, 1, name); assert.equal(references[0].variable, source);
        assert.equal(references[0].access, 'read'); assert.ok(index.diagnostics.some(d => d.id === step.id && d.code === 'dynamic-condition-selection'));
    }
    const names = run('1.28'), nameIndex = buildVariableTraceIndex(workflow(names));
    assert.equal(refs(nameIndex, names, 'condition-name-11 typed string merge spelling')[0].variable, 'Token');
    const rejected = r.steps.find(s => s.name === 'condition-format-6 typed Content');
    assert.equal(rejected.output, 'Failure'); assert.deepEqual(refs(index, r, rejected.name), []);
    assert.ok(index.diagnostics.some(d => d.id === rejected.id && d.code === 'unsupported-condition-operand'));
});

test('unsupported scalar paths do not invent an owner from rejected dotted selections', () => {
    const r = run('1.28'), index = buildVariableTraceIndex(workflow(r));
    for (const name of ['condition-name-0 dotted scalar key', 'condition-name-1 qualified scalar key', 'condition-name-3 dotted number key', 'condition-name-4 qualified number key']) {
        const step = r.steps.find(s => s.name === name); assert.equal(step.output, 'Failure');
        assert.deepEqual(refs(index, r, name), []);
        assert.ok(index.diagnostics.some(d => d.id === step.id && d.code === 'unsupported-condition-path'));
    }
    assert.equal(refs(index, r, 'condition-name-6 xml child versus dotted key')[0].variable, 'Payload');
});

test('Decision encoding, groups and unsupported imported merge selections keep their observed distinctions', () => {
    const r = run('1.31'), index = buildVariableTraceIndex(workflow(r));
    const names = r.steps.filter(s => s.activityName === 'DecisionActivity');
    const step = n => names.find(s => s.name.startsWith(`decision-format-${n} `));
    for (const n of [12, 13]) { assert.equal(step(n).output, `Else ${n}`); assert.deepEqual(refs(index, r, step(n).name), []); }
    assert.equal(refs(index, r, step(2).name)[0].variable, 'T&#111;ken');
    assert.equal(refs(index, r, step(30).name)[0].variable, 'T&amp;#111;ken');
    assert.equal(refs(index, r, step(33).name)[0].variable, 'P&#97;yload');
    assert.deepEqual(refs(index, r, step(10).name).map(ref => ref.variable), ['Token']);
    for (const n of [11, 19, 20, 21, 22, 23, 24]) {
        assert.equal(step(n).output, `Else ${n}`);
        assert.deepEqual(refs(index, r, step(n).name), []);
        assert.ok(index.diagnostics.some(d => d.id === step(n).id && d.code === 'unsupported-condition-operand'));
    }
    // Follow-up comparisons against the source text also failed to match.
    // Neither experiment proves a read or the cause of that behavior.
    const values = run('1.32'), valueIndex = buildVariableTraceIndex(workflow(values));
    for (const s of values.steps.filter(s => s.activityName === 'DecisionActivity')) {
        assert.match(s.output, /^Else /); assert.deepEqual(refs(valueIndex, values, s.name), []);
        assert.ok(valueIndex.diagnostics.some(d => d.id === s.id && d.code === 'unsupported-condition-operand'));
    }
});

test('local and system declarations with the same name retain separate identities regardless of declaration order', () => {
    const r = run('1.32');
    assert.deepEqual(r.observedVariableSnapshots.find(v => v.name === 'Date'), { name: 'Date', type: 'String', value: 'LOCAL_DATE' });
    const declarations = r.declarations.filter(d => d.value.name === 'Date');
    assert.deepEqual(declarations.map(d => d.type), ['System', 'String']);
    for (const order of [declarations, [...declarations].reverse()]) {
        const data = { cells: [
            { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { type: 'Variable', value: order } },
            { id: 'rule', type: 'springcm.Diamond', activityName: 'RuleActivity', condition: { type: 'Condition', value: { conditions: [
                { leftOperand: { type: 'Variable', value: { type: 'System', value: 'Date' } }, comparisonOperator: 'equals',
                    rightOperand: { type: 'Variable', value: { type: 'String', value: 'Date' } } },
            ] } } },
        ] };
        const before = structuredClone(data), index = buildVariableTraceIndex(data);
        const local = traceVariable(index, 'Date'), system = traceVariable(index, 'Date (System)');
        assert.equal(local.variable.declared, true); assert.equal(local.variable.type, 'Text'); assert.equal(local.summary.reads, 1);
        assert.equal(system.variable.declared, true); assert.equal(system.variable.type, 'System'); assert.equal(system.summary.reads, 1);
        assert.deepEqual(index.diagnostics, []); assert.deepEqual(data, before);
        data.cells[0].definedVariables.value = [...order, structuredClone(declarations[0])];
        const duplicate = buildVariableTraceIndex(data);
        assert.equal(traceVariable(duplicate, 'Date').diagnostics.length, 0);
        assert.equal(traceVariable(duplicate, 'Date (System)').diagnostics[0].code, 'duplicate-declaration');
    }
});
