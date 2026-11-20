import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-conversion-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import { buildVariableTraceIndex as buildPending, traceVariable } from '../src/utils/variableTrace.js';
import { decodeClmText } from '../src/utils/decodeClmText.js';

const run = revision => fixture.runs.find(r => r.revision === revision);
const workflow = r => ({ cells: [
    { id: 'start', type: 'springcm.Circle', activityName: 'StartActivity', definedVariables: { type: 'Variable', value: structuredClone(r.declarations) } },
    ...r.steps.filter(s => s.activityName === 'ConvertJsonToXmlActivity').map(s => ({ id: s.id, type: 'springcm.Step',
        activityName: s.activityName, name: { type: 'String', value: s.name }, ...structuredClone(s.input) })),
] });
const step = (r, n) => r.steps.find(s => s.activityName === 'ConvertJsonToXmlActivity' && new RegExp(`^convert-(?:input|output|path|xml)-${n} `).test(s.name));
const references = (index, s, field) => index.references.filter(ref => ref.id === s.id && ref.path.startsWith(field));
const issue = (index, s, code) => index.diagnostics.find(d => d.id === s.id && d.code === code);

test('JSON-to-XML source paths and XML-to-JSON full keys retain distinct ownership', () => {
    const r = run('1.41'), data = workflow(r), before = structuredClone(data), index = buildVariableTraceIndex(data);
    assert.equal(r.observedVariableSnapshots.find(v => v.name === 'JsonSource.Child').value, '{"Root":{"Value":"DOTTED_JSON"}}');
    assert.match(r.observedVariableSnapshots.find(v => v.name === 'Converted5').value, /BASE_JSON/);
    const [json] = references(index, step(r, 5), 'jsonToXmlVariable');
    assert.equal(json.variable, 'JsonSource'); assert.equal(json.targetKind, 'path'); assert.equal(json.access, 'read');
    assert.match(r.observedVariableSnapshots.find(v => v.name === 'Converted26').value, /DOTTED_XML/);
    const [xml] = references(index, step(r, 26), 'xmlToJsonVariable');
    assert.equal(xml.variable, 'Payload.Child'); assert.equal(xml.targetKind, 'key'); assert.equal(xml.access, 'read');
    assert.equal(traceVariable(index, 'Payload').references.some(ref => ref.id === step(r, 26).id), false);
    assert.equal(references(index, step(r, 42), 'jsonToXmlVariable')[0].value, 'Payload.Root.Json');
    assert.deepEqual(data, before);
});

test('conversion sources apply native name matching and one entity decode while preserving stored locations', () => {
    const r = run('1.41'), data = workflow(r), index = buildVariableTraceIndex(data);
    for (const [n, field, name] of [[1,'jsonToXmlVariable','JsonSource'],[2,'jsonToXmlVariable','é'],[3,'jsonToXmlVariable','JsonSource'],
        [4,'jsonToXmlVariable','J&#115;onSource'],[22,'xmlToJsonVariable','Payload'],[23,'xmlToJsonVariable','á'],
        [24,'xmlToJsonVariable','Payload'],[25,'xmlToJsonVariable','P&#97;yload']]) {
        const [ref] = references(index, step(r,n),field);assert.equal(ref.variable,name, String(n));assert.equal(ref.path,field+'.value.value');
    }
    const pending = buildPending(data);assert.equal(pending.references.length,0);
    assert.ok(pending.diagnostics.some(d=>d.code==='name-matching-pending'));
});

test('conversion source prefix rules distinguish direct text, scalar selectors and XML selectors', () => {
    const r = run('1.43'), index = buildVariableTraceIndex(workflow(r));
    for(const s of r.steps.filter(s=>s.activityName==='ConvertJsonToXmlActivity'&&/^convert-path-(?:[0-9]|[12][0-9]|3[01]) /.test(s.name))){
        const n=Number(/^convert-path-(\d+)/.exec(s.name)[1]);
        const observed=r.observedVariableSnapshots.find(v=>v.name==='Converted'+n).value;
        const expected=observed.includes('ROOT_VARIABLE_JSON')?'Variable':observed.includes('ROOT_XMLVARIABLES_JSON')?'XmlVariables':'JsonSource';
        const [ref]=references(index,s,'jsonToXmlVariable');assert.equal(ref.variable,expected,s.name);assert.equal(ref.access,'read');assert.notEqual(ref.namespace,'System');
    }
    for(const [n,name] of [[34,'System'],[35,'Content'],[36,'System'],[37,'Content']]){
        const [ref]=references(index,step(r,n),'jsonToXmlVariable');assert.equal(ref.variable,name);assert.equal(ref.namespace,'Variable');
    }
    for(const [n,name] of [[50,'Variable.Payload'],[51,'Payload'],[52,'Variable.Payload'],[53,'XmlVariables.Payload'],[54,'Payload'],[55,'Payload']])
        assert.equal(references(index,step(r,n),'xmlToJsonVariable')[0].variable,name);
    for(const name of ['Variable.Payload','XmlVariables.Payload'])assert.match(r.steps.find(s=>s.name==='Verify persisted '+name).messages[0], /QUALIFIED_XML|NAMESPACE_XML/);
});

test('computed conversion sources keep input reads and expose the unresolved selected name', () => {
    for(const [revision, numbers] of [['1.41',[9,10,12,30,31,33]],['1.43',[38,39,40,41,42,43,44,45,46,47,48,49]]]){
        const r=run(revision),index=buildVariableTraceIndex(workflow(r));
        for(const n of numbers){const s=step(r,n),json=s.input.conversionType.value==='jsonToXml',field=json?'jsonToXmlVariable':'xmlToJsonVariable';
            assert.deepEqual(references(index,s,field).map(ref=>[ref.variable,ref.access]),[[json?'JsonSourceName':'XmlSourceName','read']],s.name);
            assert.ok(issue(index,s,'dynamic-conversion-source'),s.name);
        }
    }
    const r=run('1.41'),index=buildVariableTraceIndex(workflow(r));
    for(const n of [11,32]){const s=step(r,n);assert.ok(issue(index,s,'dynamic-conversion-source'));assert.deepEqual(references(index,s,n===11?'jsonToXmlVariable':'xmlToJsonVariable'),[]);}
});

test('conversion outputs use full local destinations and keep source expression reads separate', () => {
    const r=run('1.42'),index=buildVariableTraceIndex(workflow(r));
    for(const offset of [0,29])for(const [n,name] of [[0,'Result'],[1,'Result'],[2,'é'],[3,'Result'],[4,'R&#101;sult'],[5,'Result.Child'],[6,'Result'],[7,'Result'],[8,'XmlVariables.Result'],[9,'System.Result'],[10,'System.Result'],[11,'Content.Result'],[26,'ResultXml'],[27,'ResultXml.Child'],[28,'ResultXml']]){
        const [ref]=references(index,step(r,n+offset),'outputVariable');assert.equal(ref.variable,name, String(n+offset));assert.equal(ref.access,'write');assert.equal(ref.targetKind,'key');assert.equal(ref.namespace,'Variable');
    }
    for(const n of [20,21,23,25,49,50,52,54]){const s=step(r,n);assert.deepEqual(references(index,s,'outputVariable').map(ref=>[ref.variable,ref.access]),[['OutputName','read']]);assert.ok(issue(index,s,'dynamic-output-target'));}
    for(const n of [24,53]){const s=step(r,n);assert.deepEqual(references(index,s,'outputVariable'),[]);assert.ok(issue(index,s,'dynamic-output-target'));}
    for(const n of [22,51])assert.deepEqual(references(index,step(r,n),'outputVariable').map(ref=>[ref.variable,ref.access]),[['&lt;%#Variable.OutputName%&gt;','write']]);
});

test('conversion output prefixes and computed selectors follow the observed formats in both directions', () => {
    const r=run('1.44'),index=buildVariableTraceIndex(workflow(r));
    for(const s of r.steps.filter(s=>s.activityName==='ConvertJsonToXmlActivity')){
        if(s.name.includes('computed ')){
            assert.deepEqual(references(index,s,'outputVariable').map(ref=>[ref.variable,ref.access]),[['OutputName','read']],s.name);
            assert.ok(issue(index,s,'dynamic-output-target'));continue;
        }
        const name=s.history.map(h=>decodeClmText(h).text).map(h=>/^Setting variable '([^']+)' to /.exec(h)?.[1]).find(Boolean);
        assert.ok(name,s.name);const [ref]=references(index,s,'outputVariable');assert.equal(ref.variable.toLowerCase(),name.toLowerCase(),s.name);assert.equal(ref.access,'write');assert.equal(ref.namespace,'Variable');
    }
});

test('inactive conversion sources and unsupported representations do not fabricate read or write targets', () => {
    const r=run('1.41'),data=workflow(r);data.cells=data.cells.slice(0,1);
    data.cells.push({id:'json',type:'springcm.Step',activityName:'ConvertJsonToXmlActivity',conversionType:{type:'String',value:'jsonToXml'},
        jsonToXmlVariable:{type:'Variable',value:{type:'String',value:'JsonSource'}},xmlToJsonVariable:{type:'Variable',value:{type:'Xml',value:'Payload'}},outputVariable:{type:'Variable',value:[{type:'String',value:'Bogus'}]}},
    {id:'xml',type:'springcm.Step',activityName:'ConvertJsonToXmlActivity',conversionType:{type:'String',value:'xmlToJson'},xmlToJsonChooserType:{type:'String',value:'variable'},
        xmlToJsonVariable:{type:'Future',value:'Bogus'},jsonToXmlVariable:{type:'Variable',value:{type:'String',value:'JsonSource'}},outputVariable:'Bogus'});
    const before=structuredClone(data),index=buildVariableTraceIndex(data);
    assert.deepEqual(index.references.map(ref=>[ref.id,ref.variable,ref.access]),[['json','JsonSource','read']]);
    assert.equal(index.diagnostics.length,3);assert.deepEqual(data,before);
});

test('populated XML controls establish the source identity across all observed selector types', () => {
    const r=run('1.45'),data=workflow(r),before=structuredClone(data),index=buildVariableTraceIndex(data);
    for(let n=0;n<=30;n++){
        const s=step(r,n),observed=r.observedVariableSnapshots.find(v=>v.name==='Converted'+n).value;
        if(s.output==='Failure')continue;
        const expected=Object.entries({BASE_XML:'Payload',QUALIFIED_XML:'Variable.Payload',NAMESPACE_XML:'XmlVariables.Payload',SYSTEM_XML:'System.Payload',CONTENT_XML:'Content.Payload'}).find(([marker])=>observed.includes(marker))?.[1];
        assert.ok(expected,s.name);const [ref]=references(index,s,'xmlToJsonVariable');assert.equal(ref.variable,expected,s.name);assert.equal(ref.access,'read');assert.equal(ref.namespace,'XmlVariables');assert.equal(ref.targetKind,'key');
    }
    for(const name of ['System.Payload','Content.Payload'])assert.match(r.steps.find(s=>s.name==='Verify persisted '+name).messages[0],/SYSTEM_XML|CONTENT_XML/);
    for(const [n,field,name] of [[31,'jsonToXmlVariable','JsonSource'],[32,'xmlToJsonVariable','Payload']])assert.equal(references(index,step(r,n),field)[0].variable,name);
    for(const n of [33,34,35,36]){
        const s=step(r,n),json=n<35;assert.equal(s.output,'Success');
        assert.deepEqual(references(index,s,json?'jsonToXmlVariable':'xmlToJsonVariable').map(ref=>[ref.variable,ref.access]),[[json?'JsonSourceName':'XmlSourceName','read']]);
        assert.ok(issue(index,s,'dynamic-conversion-source'));
    }
    assert.deepEqual(data,before);
});

test('encoded source prefixes are verified using steps that CLM maps to their executed configuration', () => {
    const r=run('1.45'),index=buildVariableTraceIndex(workflow(r));
    assert.equal(run('1.43').unmappedCases.length,2);assert.deepEqual(r.unmappedCases,[]);
    for(const n of [37,38]){
        const s=step(r,n);assert.equal(s.output,'Success');
        const [ref]=references(index,s,'jsonToXmlVariable');assert.equal(ref.variable,'JsonSource');assert.equal(ref.sourceValue,s.input.jsonToXmlVariable.value);
        assert.match(r.observedVariableSnapshots.find(v=>v.name==='Converted'+n).value,/BASE_JSON/);
    }
});
