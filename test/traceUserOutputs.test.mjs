import assert from 'node:assert/strict';
import test from 'node:test';
import fixture from './fixtures/clm-user-output-runtime.json' with {type:'json'};
import {buildVariableTraceIndex} from './traceAnalyzerHarness.mjs';
import {buildVariableTraceIndex as buildPending,traceVariable} from '../src/utils/variableTrace.js';
const run=revision=>fixture.runs.find(r=>r.revision===revision);
const activities=['ResourceVariableActivity','FindUserActivity','DecisionActivity','ConvertJsonToXmlActivity'];
const outputField=s=>({ResourceVariableActivity:'setVariable',FindUserActivity:'outputActorVariableName',DecisionActivity:'outputDecision',ConvertJsonToXmlActivity:'outputVariable'})[s.activityName];
const workflow=r=>({cells:[{id:'start',type:'springcm.Circle',activityName:'StartActivity',definedVariables:{type:'Variable',value:structuredClone(r.declarations)}},...r.steps.filter(s=>activities.includes(s.activityName)).map(s=>({id:s.id,type:'springcm.Step',activityName:s.activityName,name:{type:'String',value:s.name},...structuredClone(s.input)}))]});
const step=(r,n)=>r.steps.find(s=>s.activityName===r.cases[n].activityName&&s.name===r.cases[n].id+' '+r.cases[n].name);
const refs=(index,s)=>index.references.filter(r=>r.id===s.id&&r.path.startsWith(outputField(s)));
const issue=(index,s,code)=>index.diagnostics.find(d=>d.id===s.id&&d.code===code);
const destinations=(r,c)=>r.targetIdentities.variables.filter(v=>c.candidates.includes(v.name)&&(v.containsSubmittedBy||v.matchesSubmittedByEmail||v.containsMarker));

test('Resource Variable output paths and Find User full keys retain different ownership',()=>{
 const r=run('1.49'),data=workflow(r),before=structuredClone(data),index=buildVariableTraceIndex(data);
 for(const [n,base] of [[31,'Result31'],[32,'Result32'],[33,'Result33']]){
  const [ref]=refs(index,step(r,n));assert.equal(ref.variable,base);assert.equal(ref.value,base+'.Root.Slot');assert.equal(ref.access,'write');assert.equal(ref.targetKind,'path');
  const populated=destinations(r,r.cases[n]);assert.deepEqual(populated.map(v=>v.name),[base]);assert.ok(populated[0].ownUidInPaths.includes(base+'.Root'));
 }
 for(const n of [84,85,86]){
  const s=step(r,n),name='Result'+n+'.Root.Slot';assert.deepEqual(destinations(r,r.cases[n]).map(v=>v.name),[name]);
  const [ref]=refs(index,s);assert.equal(ref.variable,name);assert.equal(ref.access,'write');assert.equal(ref.targetKind,'key');assert.equal(traceVariable(index,'Result'+n).references.some(r=>r.id===s.id),false);
 }
 assert.deepEqual(data,before);
});

test('Find User outputs resolve observed local destination names across all nine serialized types',()=>{
 const r=run('1.49'),index=buildVariableTraceIndex(workflow(r));
 for(let n=53;n<=79;n++){
  const s=step(r,n),[destination]=destinations(r,r.cases[n]);assert.ok(destination,s.name);const [ref]=refs(index,s);
  assert.equal(ref.variable,destination.name,s.name);assert.equal(ref.namespace,'Variable');assert.equal(ref.access,'write');
 }
 for(const n of [0,1,2,3,4,5,6,7,8,9,10,11,12,13,15,16,18,19,35,37,38,39,40,87,88,89,90,91,92,93]){
  const s=step(r,n),[destination]=destinations(r,r.cases[n]);assert.ok(destination,s.name);assert.equal(refs(index,s)[0].variable,destination.name,s.name);
 }
});

test('user output names retain native Unicode matching, one entity decode and original locations',()=>{
 const r=run('1.49'),data=workflow(r),index=buildVariableTraceIndex(data);
 for(const [n,name] of [[28,'éResult28'],[29,'Result29'],[30,'Res&#117;lt30'],[81,'éResult81'],[82,'Result82'],[83,'Res&#117;lt83']]){
  const s=step(r,n),[ref]=refs(index,s);assert.equal(ref.variable,name);assert.equal(ref.sourceValue,s.input[outputField(s)].value.value);assert.equal(ref.path,outputField(s)+'.value.value');
 }
 for(const n of [27,80]){const s=step(r,n);assert.ok(issue(index,s,'ambiguous-variable-name'));assert.deepEqual(refs(index,s),[]);}
 const pending=buildPending(data);assert.ok(pending.diagnostics.some(d=>d.code==='name-matching-pending'));assert.equal(pending.references.some(ref=>[27,28,29,30,80,81,82,83].some(n=>ref.id===step(r,n).id&&ref.access==='write')),false);
});

test('computed user destinations retain their input reads without fabricating a stored variable',()=>{
 const r=run('1.49'),index=buildVariableTraceIndex(workflow(r));
 for(const n of [41,42,43,44,45,46,47,50,51,52,94,95,96,97,98,99,100,101,102,103,104,105]){
  const s=step(r,n);assert.deepEqual(refs(index,s).map(r=>[r.variable,r.access]),[['Target'+n,'read']],s.name);assert.ok(issue(index,s,'dynamic-output-target'),s.name);
 }
 assert.equal(index.variables.some(v=>v.name.startsWith('<%#')),false);
});

test('unsupported user output shapes remain inspectable without invented writes',()=>{
 const r=run('1.49'),data=workflow(r);data.cells=data.cells.slice(0,1);data.cells.push(
 {id:'future',type:'springcm.Step',activityName:'FindUserActivity',outputActorVariableName:{type:'Variable',value:{type:'Future',value:'Bogus'}}},
 {id:'array',type:'springcm.Step',activityName:'ResourceVariableActivity',setVariable:{type:'Variable',value:[{type:'User',value:'Bogus'}]}},
 {id:'primitive',type:'springcm.Step',activityName:'FindUserActivity',outputActorVariableName:'Bogus'});
 const before=structuredClone(data),index=buildVariableTraceIndex(data);assert.deepEqual(index.references,[]);assert.equal(index.diagnostics.filter(d=>d.code==='unsupported-output-selection').length,3);assert.deepEqual(data,before);
});

test('Resource namespace failures retain a location without borrowing Find User output identities',()=>{
 for(const [revision,numbers]of [['1.49',[14,17,20,21,22,23,24,25,26,34,36,48,49]],['1.50',Array.from({length:14},(_,i)=>i)]]){
  const r=run(revision),index=buildVariableTraceIndex(workflow(r));
  for(const n of numbers){const s=step(r,n);assert.deepEqual(refs(index,s),[],s.name);assert.ok(issue(index,s,'unsupported-output-selection'),s.name);
   if(revision==='1.50'){
    assert.deepEqual(r.steps.find(s=>s.name===r.cases[n].id+' verify XML control').messages,['control:True|uidPresent:True']);
    assert.deepEqual(r.steps.find(s=>s.name.startsWith(r.cases[n].id+' ')&&s.activityName==='LogActivity'&&!s.name.endsWith('verify XML control')).messages,['storedOwn:False']);
   }
  }
 }
});

test('casing without duplicate declarations resolves both user output destinations',()=>{
 const r=run('1.50'),index=buildVariableTraceIndex(workflow(r));
 for(const n of [62,63]){const s=step(r,n),[ref]=refs(index,s);assert.equal(ref.variable,'CaseDestination'+n);assert.equal(ref.sourceValue,('CaseDestination'+n).toUpperCase());assert.deepEqual(destinations(r,r.cases[n]).map(v=>v.name),[ref.variable]);}
});

test('ordered output prefix passes match Decision, conversion and Find User controls',()=>{
 const r=run('1.50'),index=buildVariableTraceIndex(workflow(r));
 for(let n=14;n<62;n++){const s=step(r,n),[destination]=destinations(r,r.cases[n]);assert.ok(destination,s.name);const [ref]=refs(index,s);assert.equal(ref.variable,destination.name,s.name);assert.equal(ref.targetKind,'key');assert.equal(ref.access,'write');}
});

test('conversion performs an additional XML lookup only when the selected destination is XML',()=>{
 const r=run('1.51'),data=workflow(r),before=structuredClone(data),index=buildVariableTraceIndex(data);
 for(const n of [...Array.from({length:19},(_,n)=>n),20,21,22,23,28,30,31,32,33,36,37]){
  const s=step(r,n),[destination]=destinations(r,r.cases[n]);assert.ok(destination,s.name);assert.equal(refs(index,s)[0].variable,destination.name,s.name);
 }
 assert.equal(refs(index,step(r,13))[0].variable,'XmlVariables.Destination13');
 assert.equal(refs(index,step(r,17))[0].variable,'Destination17');
 assert.equal(refs(index,step(r,18))[0].variable,'XmlVariables.Destination18');
 assert.equal(step(r,19).output,'Failure'); // No successful-write claim follows from its configured target.
 for(const n of [30,31,32,33])assert.equal(refs(index,step(r,n))[0].targetKind,'key');
 assert.deepEqual(data,before);
});

test('three-prefix controls preserve ordered extraction rather than removing every prefix',()=>{
 const r=run('1.52'),index=buildVariableTraceIndex(workflow(r));
 for(const n of [0,1,2,3,4,5,6,7,8,9,13,14]){
  const s=step(r,n),[destination]=destinations(r,r.cases[n]);assert.ok(destination,s.name);assert.equal(refs(index,s)[0].variable,destination.name,s.name);
 }
});

test('XML-to-JSON destination identity follows separately seeded and observed XML controls',()=>{
 const r=run('1.52'),index=buildVariableTraceIndex(workflow(r));
 for(const n of [10,11,12]){
  const c=r.cases[n],s=step(r,n);assert.equal(s.output,'Success');
  const controls=r.steps.filter(s=>s.name.startsWith(c.id+' seed ')&&s.activityName==='LogActivity');assert.equal(controls.length,c.candidates.length);assert.ok(controls.every(s=>s.messages.length===1&&s.messages[0]==='seeded:True'));
  const snapshots=r.targetIdentities.variables.filter(v=>c.candidates.includes(v.name));
  assert.deepEqual(snapshots.filter(v=>!v.controlInPaths.length).map(v=>v.name),[c.target]);
  assert.ok(snapshots.filter(v=>v.name!==c.target).every(v=>v.controlInPaths.length===1));
  assert.equal(refs(index,s)[0].variable,c.target); // A configured write does not promise usable JSON in an XML variable.
 }
});

test('all nine selector types retain the observed XML destination names, including longer prefixes',()=>{
 const r=run('1.53'),data=workflow(r),index=buildVariableTraceIndex(data);
 for(const [n,c]of r.cases.entries()){
  const s=step(r,n),[destination]=destinations(r,c);assert.ok(destination,s.name);assert.equal(refs(index,s)[0].variable,destination.name,s.name);assert.equal(refs(index,s)[0].namespace,'Variable');
 }
 const r2=run('1.51'),other=workflow(r2),s=step(r2,17);
 assert.equal(refs(buildVariableTraceIndex(other),s)[0].variable,'Destination17');
 const declaration=other.cells[0].definedVariables.value.find(d=>d.value.name==='XmlVariables.Destination17');declaration.type='String';declaration.value.displayType='Text';
 assert.equal(refs(buildVariableTraceIndex(other),s)[0].variable,'XmlVariables.Destination17','An edited destination type must invalidate its previous lookup behavior.');
});
