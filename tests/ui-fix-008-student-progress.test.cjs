const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const storePath='src/app/core/api-data/home-dashboard-api-store.service.ts';
const template=read('src/app/features/home/home.component.html');
const source=read(storePath);
function compile(file, imports={}) {
  const result=ts.transpileModule(read(file),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
  assert.deepEqual(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
  const mod={exports:{}};
  new Function('exports','module','require',result.outputText)(mod.exports,mod,name=>{
    assert.ok(Object.hasOwn(imports,name),`unexpected import ${name}`); return imports[name];
  });
  return mod.exports;
}
const progress=compile('src/app/core/api-data/home-student-progress.ts');
const summary=(competencies,averageCompetencyProgress=0)=>({enrollmentId:'enrollment-a',learnerProfileId:'learner-a',competencies,averageCompetencyProgress,completedMinutes:60,plannedMinutes:120,catchupMinutes:0,totalTopics:2,validatedTopics:1});
for(const [name,value,state] of [
  ['empty dictionary',summary({}),'empty'],
  ['existing but unassessed competency',summary({CP1:0}),'ready'],
  ['actual non-zero result',summary({CP1:60,CP2:100},80),'ready'],
  ['no summary',null,'unavailable'],
  ['no enrollment',{competencies:{}},'unavailable'],
  ['missing map',summary(undefined),'unavailable'],
  ['null map',summary(null),'unavailable'],
  ['array map',summary([]),'unavailable'],
  ['malformed score',summary({CP1:'0'}),'unavailable'],
  ['negative score',summary({CP1:-1}),'unavailable'],
  ['score > 100',summary({CP1:101}),'unavailable'],
  ['blank competency code',summary({' ':0}),'unavailable'],
  ['invalid aggregate',summary({CP1:0},NaN),'unavailable'],
]) test(name,()=>assert.equal(progress.readStudentProgress(value),state));
function signal(initial){let v=initial;const f=()=>v;f.set=x=>{v=x};f.asReadonly=()=>f;return f;}
function makeStore(initial=Promise.resolve(summary({CP1:0}))) {
  const effects=[]; const calls=[]; const notices=[];
  let response=initial;
  const cohort=signal({apiId:'cohort-a',referentialVersionId:'version-a'});
  const session=signal({userId:'user-a',organizationId:'org-a',permissions:[]});
  const loaded=signal(true), workspaceError=signal(false), role=signal('stagiaire');
  const values={
    '../reporting/reporting-api.service':{ReportingApiService:{myLearnerDashboard:id=>{calls.push(id);return response;}}},
    '../students/student-profile-api.service':{StudentProfileApiService:{topics:()=>Promise.resolve([]),driving:()=>Promise.resolve([])}},
    '../training-delivery/training-delivery-api.service':{TrainingDeliveryApiService:{list:()=>Promise.resolve([])}},
    '../workspace/workspace-context.service':{WorkspaceContextService:{cohort,remoteWorkspaceLoaded:loaded,remoteWorkspaceError:workspaceError}},
    '../session/session.service':{SessionService:{session,role}},
    '../realtime/realtime.service':{RealtimeService:{start:()=>Promise.resolve(),lastEvent:signal(null)}},
    '../notifications/application-notification.service':{ApplicationNotificationService:{error:key=>notices.push(key)}},
    '../i18n/translate.service':{TranslateService:{locale:()=> 'fr',instant:k=>k}},
    './home-student-progress':progress,
    '@angular/core':{Injectable:()=>c=>c,inject:x=>x,signal,computed:f=>f,effect:f=>effects.push(f),untracked:f=>f()},
    'rxjs':{firstValueFrom:x=>x},
  };
  const {HomeDashboardApiStoreService}=compile(storePath,values);
  const store=new HomeDashboardApiStoreService();
  return {store,calls,notices,cohort,session,loaded,workspaceError,role,effects,setResponse:r=>response=r};
}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
test('store distinguishes loading, confirmed empty and 0% evaluated data',async()=>{
  const d=deferred();const {store,setResponse,calls}=makeStore(d.promise);
  const load=store.reload();assert.equal(store.studentProgressState(),'loading');
  d.resolve(summary({}));assert.equal(await load,true);assert.equal(store.studentProgressState(),'empty');assert.equal(store.metricsAvailable(),true);
  setResponse(Promise.resolve(summary({CP1:0})));assert.equal(await store.reload(),true);assert.equal(store.studentProgressState(),'ready');assert.deepEqual(store.selfStudent().skills,{CP1:0});assert.deepEqual(calls,['cohort-a','cohort-a']);
});
test('API failure is not presented as empty or zero and retry can recover',async()=>{
  const {store,setResponse,notices}=makeStore();await store.reload();
  setResponse(Promise.reject(new Error('503')));assert.equal(await store.reload(),false);assert.equal(store.studentProgressState(),'unavailable');assert.equal(store.metricsAvailable(),false);assert.equal(store.loadError(),true);assert.deepEqual(store.selfStudent().skills,{});assert.ok(notices.includes('home.api.studentFailed'));
  setResponse(Promise.resolve(summary({CP2:60},60)));assert.equal(await store.reload(),true);assert.equal(store.studentProgressState(),'ready');assert.equal(store.loadError(),false);assert.deepEqual(store.selfStudent().skills,{CP2:60});
});
test('malformed success response is unavailable',async()=>{
  const {store}=makeStore(Promise.resolve(summary(null)));assert.equal(await store.reload(),false);assert.equal(store.studentProgressState(),'unavailable');
});
test('no selected cohort does not fetch another cohort',async()=>{
  const {store,calls,cohort}=makeStore();cohort.set(null);assert.equal(await store.reload(),false);assert.equal(store.studentProgressState(),'notSelected');assert.deepEqual(calls,[]);
});
test('late response after switching cohort is ignored before effect reruns',async()=>{
  const d=deferred();const {store,cohort,setResponse}=makeStore(d.promise);const old=store.reload();cohort.set({apiId:'cohort-b',referentialVersionId:'version-b'});setResponse(Promise.resolve(summary({CP2:60},60)));await store.reload();d.resolve(summary({CP1:100},100));assert.equal(await old,false);assert.deepEqual(store.selfStudent().skills,{CP2:60});
});
test('late response after identity change is ignored',async()=>{
  const d=deferred();const {store,session}=makeStore(d.promise);const old=store.reload();session.set({userId:'user-b',organizationId:'org-b'});d.resolve(summary({CP1:100},100));assert.equal(await old,false);assert.deepEqual(store.selfStudent().skills,{});
});
test('all static home keys, notifications, alerts and dynamic topic statuses resolve in FR/EN',()=>{
  const component=read('src/app/features/home/home.component.ts');
  const keys=new Set([...template.matchAll(/"([\w.]+)"\s*\|\s*t\b/g)].map(m=>m[1]));
  for(const s of [source,component]) for(const m of s.matchAll(/"(home\.[\w.]+)"/g))keys.add(m[1]);
  for(const status of ['not_started','in_progress','ready','presented','validated','rework'])keys.add(`sheets.status.${status}`);
  for(const l of ['fr','en']){const d=JSON.parse(read(`public/i18n/${l}.json`));for(const key of keys){const v=key.split('.').reduce((x,k)=>x?.[k],d);assert.ok(typeof v==='string'&&v.trim()&&v!==key,`${l}: ${key}`);}}
});
test('template separates empty, loading, failure and actual progress',()=>{
  for(const state of ['ready','empty','loading','notSelected'])assert.ok(template.includes(`studentProgressState() === "${state}"`));
  assert.match(template,/home\.student\.progress\.unavailable/);assert.match(template,/\(click\)="retryStudentProgress\(\)"/);
  assert.match(template,/studentProgressState\(\) === "ready" \? sam\.progress/);
});
test('realtime still reloads on competency evaluations and cohort updates',()=>{
  assert.match(source,/learning\.\\?\(|learning\\\.\(topic\|competency\|driving\)/);
  assert.match(source,/training\\\.\(session\|attendance\|enrollment\|cohort\)/);
});
