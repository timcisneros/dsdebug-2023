import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-user-runtime.json' with { type: 'json' };
import {buildVariableTraceIndex} from './traceAnalyzerHarness.mjs';
import {buildVariableTraceIndex as buildPending} from '../src/utils/variableTrace.js';
const run=revision=>fixture.runs.find(r=>r.revision===revision);
const workflow=r=>({cells:[{id:'start',type:'springcm.Circle',activityName:'StartActivity',definedVariables:{type:'Variable',value:structuredClone(r.declarations)}},...r.steps.filter(s=>['ResourceVariableActivity','FindUserActivity'].includes(s.activityName)).map(s=>({id:s.id,type:'springcm.Step',activityName:s.activityName,name:{type:'String',value:s.name},...structuredClone(s.input)}))]});
const step=(r,n)=>r.steps.find(s=>['ResourceVariableActivity','FindUserActivity'].includes(s.activityName)&&new RegExp(`^user-(?:input|format)-${n} `).test(s.name));
const refs=(i,s,p)=>i.references.filter(r=>r.id===s.id&&r.path.startsWith(p));
const issue=(i,s,code)=>i.diagnostics.find(d=>d.id===s.id&&d.code===code);

test('Resource Variable inputs match native names and decode one entity layer',()=>{
 const r=run('1.47'),data=workflow(r),before=structuredClone(data),i=buildVariableTraceIndex(data);
 for(const [n,name] of [[0,'Actor'],[1,'Actor'],[2,'ActorUid'],[3,'ActorUid'],[4,'ActorUid'],[5,'A&#99;torUid'],[6,'é']]){
  const [ref]=refs(i,step(r,n),'to');assert.equal(ref.variable,name,String(n));assert.equal(ref.path,'to.value.value');assert.equal(ref.access,'read');
 }
 const pending=buildPending(data);assert.ok(pending.diagnostics.some(d=>d.code==='name-matching-pending'));assert.deepEqual(data,before);
});

test('Resource Variable serialized types select local variables, including System and Content wrappers',()=>{
 const r=run('1.47'),i=buildVariableTraceIndex(workflow(r));
 for(const n of [2,20,21,22,23,24,25,26]){const s=step(r,n);assert.equal(s.output,'Action Executed');const [ref]=refs(i,s,'to');assert.equal(ref.variable,'ActorUid');assert.equal(ref.namespace,'Variable');assert.equal(ref.access,'read');}
});

test('user lookup text includes qualified values and nested participant email values',()=>{
 const r=run('1.47'),i=buildVariableTraceIndex(workflow(r));
 for(const [n,field,name] of [[9,'to','ActorUid'],[10,'to','ActorUid'],[11,'to','ActorEmail'],[16,'to','ActorEmail'],[17,'to','ActorEmail'],[27,'searchValue','ActorUid'],[30,'searchValue','ActorUid'],[31,'searchValue','ActorUid'],[37,'searchField','FieldName'],[39,'searchField','FieldName']]){
 const s=step(r,n),found=refs(i,s,field);assert.deepEqual(found.map(r=>[r.variable,r.access]),[[name,'read']],s.name);}
});

test('computed Resource Variable selections keep proven reads without inventing a variable name',()=>{
 const r=run('1.47'),i=buildVariableTraceIndex(workflow(r)),direct=step(r,18),nested=step(r,19);
 assert.equal(direct.output,'Action Executed');assert.deepEqual(refs(i,direct,'to').map(r=>[r.variable,r.access]),[['ActorName','read']]);assert.ok(issue(i,direct,'dynamic-user-selection'));
 assert.equal(nested.output,'Not Enough Resources');assert.deepEqual(refs(i,nested,'to'),[]);assert.ok(issue(i,nested,'unsupported-user-selection'));
 assert.equal(i.variables.some(v=>v.name.startsWith('<%#')),false);
});

test('unresolved Find User selections do not become proven reads',()=>{
 const r=run('1.47'),i=buildVariableTraceIndex(workflow(r));
 for(const [n,field] of [[28,'searchValue'],[32,'searchValue'],[33,'searchValue'],[35,'searchValue'],[36,'searchValue'],[38,'searchField']]){
  const s=step(r,n);assert.equal(s.output,'Failure');assert.deepEqual(refs(i,s,field),[],s.name);assert.ok(issue(i,s,'unsupported-user-selection'),s.name);
 }
 assert.deepEqual(refs(i,step(r,29),'searchValue'),[]);
 for(const [n,field,name] of [[12,'to','ActorUid'],[13,'to','ActorEmail'],[34,'searchValue','ActorUid'],[40,'searchField','FieldName']])assert.deepEqual(refs(i,step(r,n),field).map(r=>[r.variable,r.access]),[[name,'read']]);
});

test('Find User qualified and merge text remains readable across all nine serialized types',()=>{
 const r=run('1.48'),i=buildVariableTraceIndex(workflow(r));
 for(let n=45;n<=64;n++){
  const s=step(r,n);assert.equal(s.output,'Success');
  const field=n>=63?'searchField':'searchValue';
  assert.deepEqual(refs(i,s,field).map(r=>[r.variable,r.access]),[[n>=63?'FieldName':'ActorUid','read']],s.name);
 }
});

test('Resource Variable direct prefixes and computed names use the demonstrated local inputs',()=>{
 const r=run('1.48'),i=buildVariableTraceIndex(workflow(r));
 // The prefixed declarations stayed empty. The populated unprefixed control
 // produced the selected user, so these cannot be full prefixed-key reads.
 assert.equal(r.targetIdentities.ownPresent,true);
 assert.equal(r.targetIdentities.variables.find(v=>v.name==='QualifiedActor').valueContainsSubmittedBy,true);
 for(const name of ['Variable.QualifiedActor','XmlVariables.QualifiedActor'])assert.equal(r.targetIdentities.variables.find(v=>v.name===name).uidPresent,false);
 for(const n of [12,14,16,18,20]){
  const s=step(r,n);assert.equal(s.output,'Action Executed');assert.deepEqual(refs(i,s,'to').map(r=>[r.variable,r.access]),[['QualifiedActor','read']],s.name);
 }
 for(let n=35;n<=42;n++){const s=step(r,n);assert.equal(s.output,'Action Executed');assert.deepEqual(refs(i,s,'to').map(r=>[r.variable,r.access]),[['ActorName','read']],s.name);assert.ok(issue(i,s,'dynamic-user-selection'));}
 assert.equal(refs(i,step(r,43),'to')[0].value,'Actor.Uid');
});

test('participant entries retain their own decoding and supported selection formats',()=>{
 const r=run('1.48'),i=buildVariableTraceIndex(workflow(r));
 for(const [n,name] of [[22,'ActorUid'],[25,'é'],[27,'ActorUid'],[28,'ActorUid'],[29,'ActorUid']]){
  const s=step(r,n);assert.equal(s.output,'Action Executed');assert.deepEqual(refs(i,s,'to').map(r=>[r.variable,r.access]),[[name,'read']],s.name);
 }
 for(const n of [23,24,26,30,31,32,33,34,44]){
  const s=step(r,n);assert.equal(s.output,'Not Enough Resources');assert.deepEqual(refs(i,s,'to'),[]);assert.ok(issue(i,s,'unsupported-user-selection'),s.name);
 }
});

test('failed dotted-name setup does not establish full-name Resource Variable lookups',()=>{
 const r=run('1.48'),i=buildVariableTraceIndex(workflow(r));
 assert.equal(step(r,0).output,'Not Enough Resources');
 assert.equal(r.targetIdentities.variables.find(v=>v.name==='Actor.Dotted').uidPresent,false);
 for(const n of [3,4,5,6,7,8,9,10,11,13,15,17,19,21]){
  const s=step(r,n);assert.deepEqual(refs(i,s,'to'),[]);assert.ok(issue(i,s,'unsupported-user-selection'),s.name);
 }
});
