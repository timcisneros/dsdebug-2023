import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-iterator-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import { buildVariableTraceIndex as buildPending, traceVariable } from '../src/utils/variableTrace.js';
import { decodeClmText } from '../src/utils/decodeClmText.js';

const start = declarations => ({ id: 'start', type: 'springcm.Circle', activityName: 'StartActivity',
    definedVariables: { type: 'Variable', value: structuredClone(declarations) } });
const declaration = (name, type = 'Xml', extra = {}) => ({ type, value: {
    name, displayType: type === 'Iterator' ? 'Iterator' : 'CustomXml', ...extra,
} });

test('iterator sources follow the observed CLM casing and Unicode matching without changing XML child paths', () => {
    const run = fixture.runs.find(run => run.revision === '1.17');
    const data = { cells: [start(run.declarations)] }, before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    const owners = ['Payload', 'Payload', 'Payload', 'é', 'Straße', 'Payload', 'Payload', 'Payload', 'WidthA', 'XmlVariables', 'Variable', 'Payload'];
    const outputs = ['Step', 'Step', 'Step', 'Step', 'Step', 'Step', 'Step', 'Loop End', 'Failure', 'Failure', 'Failure', 'Failure'];
    for (const [i, probe] of run.cases.entries()) {
        assert.equal(probe.output, outputs[i]);
        const iterator = traceVariable(index, probe.iterator);
        assert.deepEqual(iterator.variable.iteratorSource, {
            path: probe.path, variable: owners[i], declared: ![8, 9, 10].includes(i),
        }, probe.name);
        const source = traceVariable(index, owners[i]);
        const ref = source.references.find(ref => ref.viaIterator === probe.iterator);
        assert.equal(ref.value, owners[i] + probe.path.slice(probe.path.indexOf('.')));
        assert.equal(ref.sourceValue || ref.value, probe.path);
        assert.equal(ref.access, 'unknown', 'A source binding does not prove execution or write-through.');
        assert.equal(ref.path, `definedVariables.value.${run.declarations.findIndex(d => d.value.name === probe.iterator)}.value.path`);
    }
    assert.deepEqual(index.diagnostics.map(issue => issue.code), Array(3).fill('undeclared-iterator-source'));
    assert.equal(traceVariable(index, 'Payload', { path: 'Payload.Root.Row' }).references.some(ref => ref.viaIterator === 'Item7'), false);
    assert.deepEqual(data, before);
});

test('pending and ambiguous iterator names do not fabricate undeclared sources or selectable source links', () => {
    const declarations = [declaration('Payload'), declaration('Item', 'Iterator', { path: 'PAYLOAD.Root.Row' })];
    const pending = buildPending({ cells: [start(declarations)] });
    assert.equal(pending.references.length, 0);
    assert.equal(traceVariable(pending, 'Item').variable.iteratorSource.variable, null);
    assert.deepEqual(pending.diagnostics.map(issue => issue.code), ['name-matching-pending']);
    declarations.push(declaration('payload'));
    const ambiguous = buildVariableTraceIndex({ cells: [start(declarations)] });
    assert.equal(ambiguous.references.length, 0);
    assert.equal(traceVariable(ambiguous, 'Item').variable.iteratorSource.variable, null);
    assert.deepEqual(traceVariable(ambiguous, 'Item').diagnostics.map(issue => issue.code), ['ambiguous-variable-name']);
    assert.equal(ambiguous.variables.some(variable => variable.name === 'PAYLOAD'), false);
});

test('loop selections use full iterator keys and preserve local source prefixes as observed in CLM', () => {
    for (const run of fixture.runs.filter(run => ['1.17', '1.18'].includes(run.revision))) {
        const data = { cells: [start(run.declarations), ...run.cases.map(probe => ({
            id: probe.id, type: 'springcm.Step', activityName: 'XPathForEachLoopActivity', xmlIterator: probe.selection,
        }))] };
        const before = structuredClone(data), index = buildVariableTraceIndex(data);
        for (const probe of run.cases) {
            const refs = index.references.filter(ref => ref.id === probe.id);
            assert.equal(refs.length, 1, probe.name);
            const key = probe.selection.value.value;
            const expected = run.revision === '1.18' && ['binding-8', 'binding-9', 'binding-15'].includes(probe.id)
                ? key : probe.iterator;
            assert.equal(refs[0].variable, expected, probe.name);
            assert.equal(refs[0].targetKind, 'key');
            assert.equal(refs[0].sourceValue || refs[0].value, key);
            assert.equal(refs[0].access, 'unknown');
        }
        if (run.revision === '1.18') {
            assert.equal(traceVariable(index, 'Item').references.some(ref => ref.id === 'binding-5'), false);
            assert.equal(traceVariable(index, 'Item.WithDot').references.some(ref => ref.id === 'binding-5'), true);
            for (const [name, source] of [['PrefixXml', 'XmlVariables'], ['PrefixVariable', 'Variable'], ['PrefixSystem', 'System']])
                assert.equal(traceVariable(index, name).variable.iteratorSource.variable, source);
        }
        assert.deepEqual(data, before);
    }
});

test('unrecognized loop selection formats stay inspectable without invented keys', () => {
    const data = { cells: [start([declaration('Item', 'Iterator', { path: 'Payload.Root.Row' }), declaration('Payload')]),
        ...[{ type: 'Variable', value: 'Item' }, { type: 'Variable', value: { type: 'FutureType', value: 'Item' } }]
            .map((xmlIterator, i) => ({ id: 'invalid-' + i, type: 'springcm.Step', activityName: 'XPathForEachLoopActivity', xmlIterator })),
    ] };
    const index = buildVariableTraceIndex(data);
    assert.equal(traceVariable(index, 'Item').summary.references, 0);
    assert.deepEqual(index.diagnostics.map(issue => issue.code), ['unsupported-iterator-selection', 'unsupported-iterator-selection']);
    assert.ok(index.diagnostics.every(issue => issue.path === 'xmlIterator'));
});

test('every observed iterator selection format retains its target or a concrete unresolved source', () => {
    const expectedTargets = {
        '1.17': Array.from({ length: 12 }, (_, i) => `Item${i}`),
        '1.18': ['Base', 'PrefixXml', 'PrefixVariable', 'PrefixSystem', 'DottedSource', 'Item.WithDot', 'ItemString', 'ItemXml', 'XmlVariables.Prefixed', 'Base.Row', 'Nested', 'NestedCase', 'NestedShort', 'Ié', 'StraßeItem', 'WidthAItem'],
        '1.19': ['SourceIdentity', 'TypeNumber', 'TypeDate', 'TypeUser', 'TypeIdList', null, null, 'Direct', 'Item.WithDot'],
        '1.20': ['SourceIdentity', 'Item.WithDot', 'Full', 'Full'],
        '1.21': ['DirectUpper', 'DirectLower', 'System.DirectSystem', 'Ié', 'Qé', 'Ié', 'TypedString', 'XmlVariables.TypedXml', null],
        '1.22': ['SourceEntity', 'ChildEntity', 'SourceSoft', 'XmlVariables.PrefixIterator', 'PrefixNumber', 'PrefixDate', 'PrefixUser', 'XmlVariables.PrefixIdList', 'Double', 'E&#233;', 'Té', 'Ué', null],
    };
    for (const run of fixture.runs) {
        const data = { cells: [start(run.declarations), ...run.cases.map(probe => ({
            id: probe.id, type: 'springcm.Step', activityName: 'XPathForEachLoopActivity', xmlIterator: probe.selection,
        }))] };
        const before = structuredClone(data), index = buildVariableTraceIndex(data);
        for (const [i, probe] of run.cases.entries()) {
            const refs = index.references.filter(ref => ref.id === probe.id);
            const notes = index.diagnostics.filter(issue => issue.id === probe.id);
            const value = probe.selection.type === 'Variable' ? probe.selection.value : probe.selection;
            if (['Content', 'System'].includes(value.type)) {
                assert.equal(probe.output, 'Failure');
                assert.equal(refs.length, 0);
                assert.deepEqual(notes.map(issue => issue.code), ['unsupported-iterator-selection']);
            } else if (value.value.includes('<%#')) {
                assert.equal(probe.output, 'Step');
                assert.equal(probe.selectionHistoryName, 'MergeItem');
                assert.deepEqual(refs.map(ref => [ref.variable, ref.access]), [['LoopName', 'read']]);
                assert.deepEqual(notes.map(issue => issue.code), ['dynamic-iterator-selection']);
            } else {
                const expected = expectedTargets[run.revision][i];
                assert.ok(expected, `${run.revision}: ${probe.name} has no expected target`);
                if (probe.selectionHistoryName) assert.ok([probe.selectionHistoryName, decodeClmText(probe.selectionHistoryName).text].includes(expected), probe.name);
                assert.deepEqual(refs.map(ref => [ref.variable, ref.access, ref.targetKind]), [[expected, 'unknown', 'key']], `${run.revision}: ${probe.name}`);
                assert.equal(refs[0].sourceValue || refs[0].value, value.value);
                assert.deepEqual(notes, []);
            }
        }
        assert.deepEqual(data, before);
    }
});

test('iterator declaration paths retain literal entities while selections decode once', () => {
    const run = fixture.runs.find(run => run.revision === '1.22');
    const data = { cells: [start(run.declarations), ...run.cases.map(probe => ({
        id: probe.id, type: 'springcm.Step', activityName: 'XPathForEachLoopActivity', xmlIterator: probe.selection,
    }))] };
    const index = buildVariableTraceIndex(data);
    assert.equal(traceVariable(index, 'SourceEntity').variable.iteratorSource.variable, 'P&#97;yload');
    assert.equal(traceVariable(index, 'SourceSoft').variable.iteratorSource.variable, 'Payload&#xAD;');
    assert.equal(traceVariable(index, 'ChildEntity').variable.iteratorSource.path, 'Payload.Root.R&#111;w');
    assert.equal(index.references.find(ref => ref.id === 'encoding-9').variable, 'E&#233;');
    assert.equal(index.references.find(ref => ref.id === 'encoding-9').sourceValue, 'E&amp;#233;');
    assert.equal(index.references.find(ref => ref.id === 'encoding-10').variable, 'Té');
    // History text renders both names alike. The completed run's variable
    // snapshot establishes which declaration the double-encoded input selected.
    const literalEntity = run.observedVariableSnapshots.find(variable => variable.name === 'E&#233;');
    assert.match(JSON.stringify(literalEntity.nodes), /DOTTED_ITERATOR_SOURCE/);
    assert.equal(run.observedVariableSnapshots.find(variable => variable.name === 'Eé').nodes, undefined);
});

test('the dotted-source control has distinct observed values and the failed setup is not treated as evidence', () => {
    const failed = fixture.runs.find(run => run.revision === '1.19').auxiliaryLogs[0];
    assert.equal(failed.clmCompilation.success, false);
    assert.deepEqual(failed.messages, []);
    const valid = fixture.runs.find(run => run.revision === '1.20');
    assert.equal(valid.auxiliaryLogs[0].clmCompilation.success, true);
    assert.deepEqual(valid.auxiliaryLogs[0].messages, [
        'BASE:<Root><Row><Value>BASE_SOURCE</Value></Row></Root> | DOTTED:<Root><Row><Value>DIRECT_DOTTED_SOURCE</Value></Row></Root>',
    ]);
    assert.deepEqual(valid.cases[0].messages, ['ITERATOR:<Row><Value>BASE_SOURCE</Value></Row>']);
});

test('iterator cycle diagnostics use resolved identities and preserve each stored source spelling', () => {
    const data = { cells: [start([
        declaration('A', 'Iterator', { path: 'b.Rows.Row' }),
        declaration('B', 'Iterator', { path: 'A\u00ad.Rows.Row' }),
    ])] };
    const before = structuredClone(data), index = buildVariableTraceIndex(data);
    assert.deepEqual(index.diagnostics.map(issue => issue.code), ['iterator-cycle']);
    assert.equal(traceVariable(index, 'A').variable.iteratorSource.variable, 'B');
    assert.equal(traceVariable(index, 'B').variable.iteratorSource.variable, 'A');
    assert.deepEqual(traceVariable(index, 'A').variable.usedByIterators, ['B']);
    assert.deepEqual(traceVariable(index, 'B').variable.usedByIterators, ['A']);
    assert.deepEqual(data, before);
});
