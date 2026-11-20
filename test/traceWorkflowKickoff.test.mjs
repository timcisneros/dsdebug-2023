import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-workflow-kickoff-runtime.json' with {type:'json'};
import {buildVariableTraceIndex} from './traceAnalyzerHarness.mjs';

const run = revision => fixture.runs.find(r => r.revision === revision);
const workflow = r => ({cells:[
    {id:'start',type:'springcm.Circle',activityName:'StartActivity',definedVariables:{value:structuredClone(r.declarations)}},
    ...r.steps.filter(s => s.activityName === 'WorkflowActivity').map(s => ({id:s.id,type:'springcm.Step',activityName:s.activityName,
        name:{type:'String',value:s.name},...structuredClone(s.input)})),
]});
const step = (r,c) => r.steps.find(s => s.activityName === 'WorkflowActivity' && s.name === c.id+' '+c.name);
const refs = (index,r,c) => index.references.filter(ref => ref.id === step(r,c).id && ref.path.startsWith('parameterVariableName.'));
const childMarkers = (r,c) => {
    const children = r.children.filter(ch => ch.parentStepId === step(r,c).id);
    assert.equal(children.length,1); assert.equal(children[0].revisionUid,r.childRevisionUid);
    return children[0].logs.find(log => log.name === 'Child incoming controls').messages[0].split('|').filter(s => s.endsWith(':True')).map(s => s.slice(0,-5)).sort();
};
const observedKey = (r,c) => {
    const markers=childMarkers(r,c),matches=Object.entries(c.candidates).filter(([,expected]) =>
        JSON.stringify([...expected].sort())===JSON.stringify(markers));
    return matches.length===1?matches[0][0]:null;
};

test('workflow kickoff selects full XML keys with native name matching across all nine selector types', () => {
    const r=run('1.75'),data=workflow(r),before=structuredClone(data),index=buildVariableTraceIndex(data),types=new Set();
    for(const c of r.cases.filter(c => !c.computed)) {
        const key=observedKey(r,c); if(!key)continue;
        const found=refs(index,r,c);
        assert.deepEqual(found.map(ref => [ref.variable,ref.access,ref.targetKind]),[[key,'read','key']],c.name);
        assert.equal(found[0].namespace,'XmlVariables'); assert.equal(found[0].path,'parameterVariableName.value.value');
        if(c.name.endsWith(' bare'))types.add(c.selection.value.type);
    }
    assert.equal(types.size,9); assert.deepEqual(data,before);
});

test('dotted kickoff keys do not become reads of the base XML variable or a child path', () => {
    const r=run('1.75'),index=buildVariableTraceIndex(workflow(r));
    for(const [n,key,marker]of [[31,'Payload.Child','KEY_CHILD'],[32,'Payload.Root.Child','KEY_ROOT_CHILD'],[33,'Payload.Root.Marker','KEY_ROOT_MARKER']]){
        const c=r.cases.find(c => c.id==='workflow-kickoff-'+n);
        assert.deepEqual(childMarkers(r,c),[marker]);assert.equal(refs(index,r,c)[0].variable,key);
        const control=r.steps.find(s => s.name==='Verify key '+key);assert.deepEqual(control.messages,['seeded:True']);
    }
    const base=r.cases.find(c => c.id==='workflow-kickoff-12');
    assert.deepEqual(childMarkers(r,base),['BASE_XML','CHILD_XML']);assert.equal(refs(index,r,base)[0].variable,'Payload');
});

test('kickoff entity decoding uses one pass and preserves source locations', () => {
    const r=run('1.76'),index=buildVariableTraceIndex(workflow(r));
    assert.deepEqual(r.steps.find(s => s.name==='Entity source control 2').messages,['seeded:True']);
    for(const c of r.cases){const key=observedKey(r,c);assert.ok(key);const [ref]=refs(index,r,c);assert.equal(ref.variable,key);assert.equal(ref.sourceValue,c.selection.value.value);}
    assert.deepEqual(r.cases.map(c => observedKey(r,c)),['Payload','P&#97;yload']);
});

test('computed kickoff tags retain verified source reads with unresolved destinations', () => {
    const r=run('1.75'),index=buildVariableTraceIndex(workflow(r));
    for(const c of r.cases.filter(c => c.computed)){
        assert.deepEqual(childMarkers(r,c),['BASE_XML','CHILD_XML']);
        assert.deepEqual(refs(index,r,c).map(ref => [ref.variable,ref.access]),[['Selector','read']]);
        assert.ok(index.diagnostics.some(d => d.id===step(r,c).id && d.code==='dynamic-workflow-kickoff'));
    }
});

test('unsupported kickoff shapes remain unresolved and extra metadata cannot inherit a read', () => {
    const r=run('1.75'),data=workflow(r);data.cells=data.cells.slice(0,2);const cell=data.cells[1];
    for(const selection of [{type:'Variable',value:{type:'FutureSelector',value:'Payload'}},
        {type:'Variable',value:[{type:'Xml',value:'Payload'}]},{type:'Number',value:'Payload'}]){
        cell.parameterVariableName=selection;
        const index=buildVariableTraceIndex(data);assert.equal(index.references.some(ref => ref.path.startsWith('parameterVariableName')),false);
        assert.ok(index.diagnostics.some(d => d.code==='unsupported-workflow-kickoff'));
    }
    cell.parameterVariableName={type:'Variable',value:{type:'Xml',value:'Payload',extra:{type:'Variable',value:{type:'String',value:'Selector'}}}};
    const index=buildVariableTraceIndex(data);
    assert.deepEqual(index.references.filter(ref => ref.path.startsWith('parameterVariableName')).map(ref => [ref.variable,ref.access]),[['Payload','read'],['Selector','unknown']]);
});

test('the baseline links the exact child instance and records text/XML copies without inferred parent writes', () => {
    const r=run('1.72'),c=r.cases[0],index=buildVariableTraceIndex(workflow(r)),s=step(r,c);
    assert.equal(r.children.length,1);assert.equal(r.children[0].parentStepId,s.id);
    assert.deepEqual(r.children[0].logs.find(l => l.name==='Child incoming controls').messages,['token:True|payload:True|params:True']);
    assert.deepEqual(r.steps.find(s => s.name==='workflow-baseline success').messages,['tokenParent:True|tokenChild:False|payloadParent:True|payloadChild:False']);
    assert.ok(index.references.filter(ref => ref.id===s.id).every(ref => ref.access==='read'));
});

test('verified qualified kickoff text reads its source before resolving a destination', () => {
    const r=run('1.77'),index=buildVariableTraceIndex(workflow(r));let checked=0;
    for(const c of r.cases.filter(c => !r.rateLimitedCases.includes(c.id))){
        assert.deepEqual(childMarkers(r,c),['BASE_XML','CHILD_XML']);
        assert.deepEqual(refs(index,r,c).map(ref => [ref.variable,ref.access]),[[c.source,'read']],c.name);
        assert.ok(index.diagnostics.some(d => d.id===step(r,c).id && d.code==='dynamic-workflow-kickoff'));
        checked++;
    }
    assert.equal(checked,13);
});

test('rate-limited launches retain their provenance and require separate successful controls', () => {
    const r=run('1.77'),index=buildVariableTraceIndex(workflow(r));
    assert.equal(r.rateLimitedCases.length,17);
    for(const id of r.rateLimitedCases){
        const c=r.cases.find(c => c.id===id),s=step(r,c);
        assert.equal(r.children.some(ch => ch.parentStepId===s.id),false);
        const controlRun=fixture.runs.find(other => ['1.78','1.79'].includes(other.revision) && other.cases.some(c => c.id===id));
        assert.ok(controlRun,id);
        const control=controlRun.cases.find(c => c.id===id);
        assert.deepEqual(control.selection,c.selection);
        assert.deepEqual(childMarkers(controlRun,control),['BASE_XML','CHILD_XML']);
        const found=refs(index,r,c);
        if(c.computed){
            assert.deepEqual(found.map(ref => [ref.variable,ref.access]),[[c.source,'read']]);
            assert.ok(index.diagnostics.some(d => d.id===s.id && d.code==='dynamic-workflow-kickoff'));
        }else{
            assert.deepEqual(found.map(ref => [ref.variable,ref.access,ref.targetKind]),[['Payload','read','key']]);
            assert.equal(found[0].path,'parameterVariableName.value');
        }
    }
});

test('all previously rate-limited formats are verified on their actual completed reruns', () => {
    let checked=0;
    for(const revision of ['1.78','1.79']){
        const r=run(revision),index=buildVariableTraceIndex(workflow(r));
        for(const c of r.cases){
            assert.deepEqual(childMarkers(r,c),['BASE_XML','CHILD_XML']);
            assert.deepEqual(refs(index,r,c).map(ref => [ref.variable,ref.access]),[[c.source||'Payload','read']],c.name);
            if(c.computed)assert.ok(index.diagnostics.some(d => d.id===step(r,c).id && d.code==='dynamic-workflow-kickoff'));
            checked++;
        }
    }
    assert.equal(checked,17);
});
