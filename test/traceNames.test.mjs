import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-name-and-merge-runtime.json' with { type: 'json' };
import { analyzeTraceNames } from '../src/server/traceExpressions.js';
import { buildVariableTraceIndex, findExpressionReferences } from './traceAnalyzerHarness.mjs';
import { buildVariableTraceIndex as buildInitial, traceVariable } from '../src/utils/variableTrace.js';
import { expressionKey, expressionRequest } from '../src/utils/expressionReferences.js';
import { decodeClmText } from '../src/utils/decodeClmText.js';
import { findTemplateReferences } from '../src/utils/templateReferences.js';

const start = (names) => ({ id: 'start', type: 'springcm.Circle', activityName: 'StartActivity',
    definedVariables: { value: names.map(name => ({ type: name === 'Date' ? 'System' : name === 'Payload' ? 'Xml' : 'String',
        value: { name, displayType: name === 'Date' ? 'System' : name === 'Payload' ? 'CustomXml' : 'Text' } })) } });
const log = (id, message) => ({ id, type: 'springcm.Step', activityName: 'LogActivity', name: { value: id }, message });
const expression = code => ({ type: 'Expression', value: { code, additionalCode: '' } });
const run = revision => fixture.runs.find(run => run.revision === revision);

test('native name matching agrees with every live Unicode and width/kana comparison', async () => {
    const cases = [run('1.6'), run('1.7')].flatMap(run => {
        const observed = run.observations[0].messages[0].split(' | ');
        return run.inputs.pairs.map(([left, right], i) => ({ left, right, equal: observed[i].endsWith(';I=True') }));
    });
    const keys = await analyzeTraceNames(cases.flatMap(sample => [sample.left, sample.right]));
    for (const [i, sample] of cases.entries()) assert.equal(keys[i * 2] === keys[i * 2 + 1], sample.equal, JSON.stringify(sample));
    for (const names of [null, [null], [{}]]) await assert.rejects(analyzeTraceNames(names), { code: 'TRACE_NAMES_INVALID' });
    await assert.rejects(analyzeTraceNames(['x'.repeat(100_001)]), { code: 'TRACE_NAMES_LIMIT' });
});

test('Unicode lookup roots and qualified getter namespaces resolve without changing XML child casing or source', () => {
    const pairs = run('1.6').inputs.pairs;
    const names = [...new Set(pairs.map(pair => pair[0])), 'Payload', 'Date'];
    const codes = pairs.flatMap(([,query], i) => [log('get-'+i, expression(`return GetVariableValue(${JSON.stringify(query)});`)),
        log('key-'+i, expression(`return _context.Variables[${JSON.stringify(query)}].Value;`))]);
    codes.push(log('qualified', expression('return GetVariableValue("vArIaBlE.UID") + GetVariableValue("xmlvariables.PAYLOAD.Root.Value");')),
        log('lower-child', expression('return GetVariableValue("payload.Root.value");')),
        log('date-key', expression('return _context.Variables["date"].Value;')),
        log('date', expression('return GetVariableValue("date") + GetVariableValue("system.DATE");')));
    const data = { cells: [start(names), ...codes] }, before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    const observed = run('1.6').observations[0].messages[0].split(' | ');
    for (const [i, [declared, query]] of pairs.entries()) {
        const equal = observed[i].endsWith(';I=True');
        for (const id of ['get-'+i, 'key-'+i]) {
            const ref = index.references.find(ref => ref.id === id);
            assert.equal(ref.variable, equal ? declared : query, id);
            assert.equal(ref.sourceValue ?? ref.value, query, id);
        }
    }
    assert.deepEqual(index.references.filter(ref => ref.id === 'qualified').map(ref => [ref.variable, ref.value]),
        [['uid','uid'],['Payload','Payload.Root.Value']]);
    assert.equal(traceVariable(index, 'Payload', { path: 'Payload.Root.Value' }).references.some(ref => ref.id === 'lower-child'), false);
    const system = index.variables.find(variable => variable.type === 'System');
    assert.equal(system.references.filter(ref => ref.id === 'date').length, 2);
    assert.equal(system.references.some(ref => ref.id === 'date-key'), false);
    assert.deepEqual(data, before);
});

test('matching pending and colliding declarations do not invent an undeclared variable or choose an owner', () => {
    const code = 'return GetVariableValue("a");';
    const request = expressionRequest({ code, additionalCode: '' });
    const analyses = new Map([[expressionKey(request), findExpressionReferences(code)]]);
    const data = { cells: [start(['A']),log('lookup',expression(code))] };
    const pending = buildInitial(data, analyses);
    assert.equal(pending.references.length, 0);
    assert.deepEqual(pending.variables.map(variable => variable.name), ['A']);
    assert.equal(pending.diagnostics[0].code, 'name-matching-pending');
    const ambiguous = buildVariableTraceIndex({ cells: [start(['A','a']),log('lookup',expression(code))] });
    assert.equal(ambiguous.references.length, 0);
    assert.equal(ambiguous.diagnostics[0].code, 'ambiguous-variable-name');
    assert.deepEqual(ambiguous.diagnostics[0].variables, ['A','a']);
});

test('merge decoding is single pass and keeps encoded source locations', () => {
    const source = '&eacute;\n&#X3C;&#37;&#35;vArIaBlE.&#233;&#37;&#X3E; &amp;lt;%#Variable.uid%&amp;gt;';
    const found = findTemplateReferences(source);
    assert.deepEqual(found.references.map(ref => [ref.namespace,ref.value,ref.offset,ref.line,ref.column]),
        [['Variable','é',9,2,1]]);
    assert.equal(decodeClmText('&Afr; &Agrave; &LT; &lt &#x1F600; &#xD800; &#1114112; &#+60;').text,
        '&Afr; À &LT; &lt 😀 &#xD800; &#1114112; <');
    const repeated = findTemplateReferences('&#233;&#60;%#Variable.uid%>\n&lt;%#Variable.uid%&gt;');
    assert.deepEqual(repeated.references.map(ref => [ref.offset,ref.line,ref.column]), [[6,1,7],[28,2,1]]);
    for (const text of ['<%#Variable.%>', '<%#System.%>', '<%#XmlVariables.%>']) {
        assert.equal(findTemplateReferences(text).references.length, 0);
        assert.equal(findTemplateReferences(text).diagnostics.length, 1);
    }
});

test('typed Log values decode entities once while expression getters keep their literal argument', () => {
    const samples = run('1.9').observations;
    const data = { cells: [start(['uid','é','&Afr;','Date']), ...samples.map(row => log(row.name,row.input.value)),
        log('getter-entity',expression('return GetVariableValue("Variable.&#233;");'))] };
    const before = structuredClone(data);
    const index = buildVariableTraceIndex(data);
    const expected = ['é','é','&Afr;','é','uid ',null,'uid','Date',null];
    for (const [i,row] of samples.entries()) {
        const refs = index.references.filter(ref => ref.id === row.name);
        assert.equal(refs.length, expected[i] === null ? 0 : 1, row.name);
        if (refs.length) assert.equal(refs[0].variable,expected[i],row.name);
    }
    assert.equal(index.references.find(ref => ref.id === 'typed-entity-0').sourceValue,'Variable.&#233;');
    assert.equal(index.references.find(ref => ref.id === 'getter-entity').variable,'&#233;');
    assert.deepEqual(data,before);
});

test('all observed Log typed values preserve literal versus qualified lookup behavior', () => {
    for (const revision of ['1.7','1.8']) {
        const observed = run(revision).observations.filter(row => row.name.startsWith('typed-'));
        for (const row of observed) {
            const input = row.input;
            const data = { cells: [start(['uid','Payload','Date']),log(row.name,input.value)] };
            const index = buildVariableTraceIndex(data);
            const resolved = row.messages[0] === 'LOCAL_UID' || row.messages[0] === 'SYNTHETIC_PAYLOAD' || row.messages[0] === '10/27/2026';
            assert.equal(index.references.length, resolved ? 1 : 0, revision+' '+row.name);
            if (resolved) assert.equal(index.references[0].access, 'read', revision+' '+row.name);
        }
    }
});

test('unqualified merge tags require a declared target and explicit Variable namespace cannot fall back to System', () => {
    const text = '<%#UID%> <%#Missing%> <%#Date%> <%#Variable.Date%> <%#XmlVariables.PAYLOAD.Root.Value%>';
    const index = buildVariableTraceIndex({cells:[start(['uid','Payload','Date']),log('tags',{type:'String',value:text})]});
    assert.equal(index.references.length, 4);
    assert.equal(index.variables.some(variable => variable.name === 'Missing'), false);
    assert.equal(index.diagnostics[0].code, 'unresolved-merge-tag');
    assert.equal(index.variables.find(variable => variable.type === 'System').summary.reads, 1);
    assert.equal(index.variables.find(variable => variable.type === 'Unknown' && variable.name === 'Date').summary.reads, 1);
});

test('merge-tag attribution covers every observed expansion in the CLM runtime matrix', () => {
    const markers = { LOCAL_UID: 'uid', SYNTHETIC_PAYLOAD: 'Payload', True: '^InstanceTrackActivity',
        NAME_MARKER_4: 'A!B', NAME_MARKER_8: 'A[B]', NAME_MARKER_12: '1', NAME_MARKER_13: 'é',
        ENTITY_MARKER_1: 'À', ENTITY_MARKER_2: '&Afr;', '10/27/2026': 'Date' };
    const cases = fixture.runs.flatMap(run => run.observations.filter(row => row.input?.tag || row.input?.value?.type === 'String')
        .map(row => ({ ...row, id: run.revision+' '+row.name, text: row.input.tag ?? row.input.value.value })));
    const data = {cells:[start([...new Set(Object.values(markers))].filter(name => !name.startsWith('^'))),
        ...cases.map(row => log(row.id,{type:'String',value:row.text}))]};
    const index = buildVariableTraceIndex(data);
    let expansions = 0;
    for (const row of cases) {
        if (row.stepFailed) continue;
        const output = row.messages.join('');
        const marker = Object.keys(markers).find(marker => output === marker || output === `<b>${marker}</b>`);
        if (!marker) continue;
        expansions++;
        const refs = index.references.filter(ref => ref.id === row.id);
        assert.equal(refs.length,1,row.id);
        const expectedName = markers[marker] === 'Date' ? index.variables.find(variable => variable.type === 'System').name : markers[marker];
        assert.equal(refs[0].variable,expectedName,row.id);
        assert.equal(refs[0].access,'read',row.id);
    }
    assert.ok(expansions >= 40, `Expected the complete expansion matrix, observed ${expansions}.`);
});
