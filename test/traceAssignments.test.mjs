import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-assignment-runtime.json' with { type: 'json' };
import { buildVariableTraceIndex } from './traceAnalyzerHarness.mjs';
import { traceVariable, buildVariableTraceIndex as buildInitial } from '../src/utils/variableTrace.js';
import { findClmTextReferences } from '../src/utils/templateReferences.js';

const declaration = (name, type = 'String', extra = {}) => ({type,value:{name,displayType:type==='Xml'?'CustomXml':type==='System'?'System':'Text',...extra}});
const start = (extra = []) => ({id:'start',type:'springcm.Circle',activityName:'StartActivity',definedVariables:{value:[
    declaration('uid'),declaration('Payload','Xml'),declaration('System','Xml'),declaration('Date','System'),
    declaration('é'),declaration('Discount%'),declaration('Dotted'),declaration('Dotted.Name'),...extra,
]}});
const run = revision => fixture.runs.find(run=>run.revision===revision);
const step = (row) => ({id:row.name,type:'springcm.Step',name:{value:row.name},activityName:row.activityName,...structuredClone(row.input)});
const typed = (name,type='String') => ({type:'Variable',value:{type,value:name}});
const update = (id,target,value) => ({id,type:'springcm.Step',activityName:'UpdateVariableActivity',name:{value:id},
    variableUpdates:{type:'VariableUpdate',value:[{variableToConfigure:target,variableValue:value}]}});

test('assignment inputs preserve the distinct literal, text-expression and typed-selection targets observed in CLM', () => {
    const rows=run('1.10').steps.filter(row=>row.activityName==='UpdateVariableActivity'&&row.name.startsWith('assignment-'));
    const data={cells:[start(rows.map(row=>declaration(row.input.variableUpdates.value[0].variableToConfigure.value.value))),...rows.map(step)]};
    const before=structuredClone(data),index=buildVariableTraceIndex(data);
    const owners=[null,'uid','uid','uid','Variable','Variable','Date','Date','System.System','Payload','Payload','XmlVariables','uid','Payload','uid','Missing','Payload'];
    const outputs=['uid','LOCAL_UID','LOCAL_UID','LOCAL_UID','','','10/27/2026','10/27/2026','','SYNTHETIC_PAYLOAD','SYNTHETIC_PAYLOAD','','LOCAL_UID','SYNTHETIC_PAYLOAD','LOCAL_UID','',''];
    for(const [i,row]of rows.entries()){
        const refs=index.references.filter(ref=>ref.id===row.name),reads=refs.filter(ref=>ref.access==='read'),writes=refs.filter(ref=>ref.access==='write');
        assert.equal(writes.length,1,row.name);assert.equal(writes[0].variable,'AssignmentOut'+i,row.name);
        assert.equal(reads.length,owners[i]===null?0:1,row.name);if(reads.length)assert.equal(reads[0].variable,owners[i],row.name);
        const observation=run('1.10').steps.find(step=>step.name===`assignment-${i} result`);
        assert.equal(observation.status,'completed');assert.deepEqual(observation.messages,['VALUE:'+outputs[i]],row.name);
    }
    const bare=index.references.find(ref=>ref.id.startsWith('assignment-1 ')&&ref.access==='write');
    assert.deepEqual(bare.assignment,{kind:'lookup',preview:'Value from Variable.uid'});
    assert.equal(index.references.find(ref=>ref.id.startsWith('assignment-0 ')).assignment.kind,'literal');
    assert.deepEqual(data,before);
});

test('typed assignment namespaces do not silently become system lookups, and writes resolve name casing', () => {
    const rows=run('1.14').steps.filter(row=>row.activityName==='UpdateVariableActivity'&&row.name.startsWith('extra-assignment-'));
    const outputs=['BareSystemResult','XmlSystemResult','BindingOut5','BindingOut7','BindingOut8','BindingOut6'];
    const index=buildVariableTraceIndex({cells:[start(outputs.map(name=>declaration(name))),...rows.map(step)]});
    const system=index.variables.find(variable=>variable.type==='System');
    assert.equal(system.summary.references,0);
    const date=index.variables.find(variable=>variable.name==='Date');
    assert.equal(date.declared,false);assert.equal(date.summary.reads,2);
    const scalar=index.references.find(ref=>ref.id.startsWith('extra-assignment-2 ')&&ref.access==='write');
    assert.equal(scalar.variable,'uid');assert.equal(scalar.sourceValue,'UID');
    const xml=index.references.find(ref=>ref.id.startsWith('extra-assignment-3 ')&&ref.access==='write');
    assert.equal(xml.variable,'Payload');assert.equal(xml.value,'Payload.Root.Value');assert.equal(xml.sourceValue,'PAYLOAD.Root.Value');
    assert.equal(traceVariable(index,'System').summary.references,0);
});

test('bare qualified Log text uses the observed lookup rules and preserves ordinary surrounding text', () => {
    const rows=run('1.14').steps.filter(row=>row.name.startsWith('bare-'));
    const data={cells:[start(),...rows.map(step)]},index=buildVariableTraceIndex(data);
    const owners=['uid','Payload','é','uid',null,'Discount%'];
    for(const [i,row]of rows.entries()){
        const refs=index.references.filter(ref=>ref.id===row.name);assert.equal(refs.length,owners[i]?1:0,row.name);
        if(refs.length){assert.equal(refs[0].variable,owners[i],row.name);assert.equal(refs[0].source,'text');assert.equal(refs[0].access,'read');assert.equal(refs[0].offset,0);}
    }
    assert.equal(findClmTextReferences('Variable.').diagnostics[0].code,'missing-text-target');
    assert.equal(findClmTextReferences('System.').references.length,0);
});

test('XML child writes retain their configured path without claiming a preserved child element or runtime value', () => {
    const rows=run('1.15').steps.filter(row=>row.activityName==='UpdateVariableActivity'&&row.name.startsWith('xml-write-'));
    const index=buildVariableTraceIndex({cells:[start(),...rows.map(step)]});
    const trace=traceVariable(index,'Payload',{path:'Payload.Root.Value'});
    assert.equal(trace.summary.writes,4);assert.equal(trace.summary.reads,0);
    assert.deepEqual(trace.references.map(ref=>ref.value),['Payload.Root.Value','Payload.Root.Value','Payload.Root.Value','Payload']);
    assert.ok(trace.references.every(ref=>ref.assignment.kind==='literal'));
    assert.deepEqual(run('1.15').steps.find(row=>row.name==='xml-write-0 result').messages,
        ['ROOT=CHILD_TEXT | CHILD= | XML=<Root>CHILD_TEXT</Root>']);
    assert.deepEqual(run('1.15').steps.find(row=>row.name==='xml-write-2 result').messages,
        ['ROOT=CHILD_XML | CHILD=CHILD_XML | XML=<Root><Value>CHILD_XML</Value></Root>']);
    assert.equal(Object.hasOwn(trace.variable,'value'),false);
});

test('rejected assignment selection shapes remain inspectable without invented targets or copy claims', () => {
    const rows=fixture.publishRejections;
    assert.ok(rows.every(row=>row.success===false));
    const data={cells:[start([declaration('Out')]),...rows.map((row,i)=>update('unsupported-'+i,typed('Out'),row.input))]};
    const before=structuredClone(data),index=buildVariableTraceIndex(data);
    assert.equal(traceVariable(index,'uid').summary.references,0);
    assert.equal(traceVariable(index,'Out').summary.writes,2);
    assert.ok(traceVariable(index,'Out').references.every(ref=>ref.assignment.kind==='unresolved'));
    assert.equal(index.diagnostics.length,2);
    assert.ok(index.diagnostics.every(issue=>issue.code==='unsupported-assignment-selection'&&issue.path==='variableUpdates.value.0.variableValue'));
    assert.deepEqual(data,before);
});

test('case variants of secret assignment targets stay hidden while name matching is pending and after resolution', () => {
    const data={cells:[start([declaration('Secret', 'String',{isSecret:true})]),
        update('secret',typed('SECRET'),{type:'String',value:'PRIVATE_CONFIG_MARKER'})]};
    const pending=buildInitial(data);
    assert.equal(pending.references.length,0);assert.ok(pending.diagnostics.some(issue=>issue.code==='name-matching-pending'));
    const resolved=buildVariableTraceIndex(data);
    assert.equal(traceVariable(resolved,'Secret').summary.writes,1);
    assert.equal(traceVariable(resolved,'SECRET'),null);
    assert.equal(traceVariable(resolved,'Secret').references[0].assignment.kind,'redacted');
    assert.doesNotMatch(JSON.stringify(resolved),/PRIVATE_CONFIG_MARKER/);
});

test('literal percent-name tags do not receive a preview promising runtime expansion', () => {
    const data={cells:[start([declaration('Out')]),update('literal-tag',typed('Out'),{type:'String',value:'<%#Variable.Discount%%>'})]};
    const trace=traceVariable(buildVariableTraceIndex(data),'Out');
    assert.equal(trace.references[0].assignment.preview,'Text with CLM merge tags');
    assert.doesNotMatch(trace.references[0].assignment.preview,/resolved at runtime/);
});

test('typed source and destination Unicode matching agrees with the live assignment probes', () => {
    const rows=run('1.16').steps.filter(row=>row.activityName==='UpdateVariableActivity'&&row.name.startsWith('unicode-assignment-'));
    const data={cells:[start([declaration('Straße'),declaration('WidthＡ'),...Array.from({length:4},(_,i)=>declaration('UnicodeOut'+i))]),...rows.map(step)]};
    const index=buildVariableTraceIndex(data),owners=['é','uid','Straße','WidthA'];
    for(const [i,row]of rows.slice(0,4).entries()){
        const read=index.references.find(ref=>ref.id===row.name&&ref.access==='read');assert.equal(read.variable,owners[i]);
    }
    const writes=rows.slice(4).map(row=>index.references.find(ref=>ref.id===row.name&&ref.access==='write'));
    assert.deepEqual(writes.map(ref=>ref.variable),['uid','é']);
    assert.deepEqual(writes.map(ref=>ref.sourceValue),['uid\u00ad','e\u0301']);
    assert.deepEqual(run('1.16').steps.filter(row=>row.activityName==='LogActivity').map(row=>row.messages[0]),
        ['VALUE:NAME_MARKER_13','VALUE:LOCAL_UID','VALUE:UNICODE_MARKER_2','VALUE:','VALUE:SOFT_TARGET_MARKER','VALUE:COMPOSED_TARGET_MARKER']);
});
