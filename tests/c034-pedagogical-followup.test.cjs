const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
function signal(initial){let v=initial;const f=()=>v;f.set=x=>{v=x};f.update=fn=>f.set(fn(v));f.asReadonly=()=>f;return f;}
function load(file,mods={}){const compiled=ts.transpileModule(read('src/app/'+file),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});assert.deepEqual(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);const m={exports:{}};new Function('exports','module','require',compiled.outputText)(m.exports,m,n=>{if(n==='@angular/core')return {Component:()=>c=>c,Injectable:()=>c=>c,ChangeDetectionStrategy:{OnPush:0},inject:x=>x,signal,computed:f=>f,effect:()=>{},untracked:f=>f()};if(mods[n])return mods[n];return new Proxy({}, {get:(_,k)=>String(k)});});return m.exports;}
function draftFixture(){
 const {SessionExecutionComponent}=load('features/session-execution/session-execution.component.ts');
 const p=Object.create(SessionExecutionComponent.prototype);
 const a={id:'a',endedAtUtc:'2026-12-18T10:00:00Z',enrollmentId:'learner-a',competencies:[{id:'crit-a'}]};
 const b={id:'b',endedAtUtc:'2026-12-18T10:30:00Z',enrollmentId:'learner-b',competencies:[{id:'crit-b'}]};
 let key='actor-a/cohort-a',confirm=true,confirmCount=0,resolveConfirm;
 Object.assign(p,{assessmentPerformance:signal('a'),assessmentCompetency:signal('crit-a'),assessmentLevel:signal('in_progress'),
   assessmentComment:signal(''),assessmentPositive:signal(''),assessmentDifficulty:signal(''),assessmentNextGoal:signal(''),
   assessmentDiscarded:signal(false),assessmentRequestId:'old-request-id',saving:signal(false),destroyed:false,
   detail:signal({canEvaluate:true,performances:[a,b]}),contextKey:()=>key});
 p.assessmentDirty=()=>!!p.assessmentPerformance() && (!!p.assessmentComment() || !!p.assessmentPositive() ||
   !!p.assessmentDifficulty() || !!p.assessmentNextGoal() || p.assessmentLevel()!=='in_progress');
 p.confirmation={ask:()=>{confirmCount++;return resolveConfirm ? new Promise(r=>resolveConfirm=r) : Promise.resolve(confirm)}};
 return {p,a,b,setConfirm:v=>confirm=v,confirmCount:()=>confirmCount,changeScope:()=>key='actor-b/cohort-b',
   waitConfirmation:()=>{resolveConfirm=()=>{}},finishConfirmation:v=>resolveConfirm(v)};
}
test('cancelled rotation change keeps exact draft and assessment selection',async()=>{
 const f=draftFixture(); f.p.assessmentComment.set('note a');f.setConfirm(false);
 await f.p.openAssessment(f.b); assert.equal(f.p.assessmentPerformance(),'a');
 assert.equal(f.p.assessmentComment(),'note a');assert.equal(f.confirmCount(),1);
});
test('confirmed rotation change clears all feedback and request identity',async()=>{
 const f=draftFixture();f.p.assessmentPositive.set('positive a');f.p.assessmentDifficulty.set('difficulty a');
 f.p.assessmentNextGoal.set('goal a');f.p.assessmentComment.set('note a');f.p.assessmentLevel.set('acquired');
 await f.p.openAssessment(f.b);assert.equal(f.p.assessmentPerformance(),'b');assert.equal(f.p.assessmentCompetency(),'crit-b');
 for(const field of ['assessmentPositive','assessmentDifficulty','assessmentNextGoal','assessmentComment'])assert.equal(f.p[field](),'');
 assert.equal(f.p.assessmentLevel(),'in_progress');assert.equal(f.p.assessmentRequestId,'');assert.equal(f.p.assessmentDiscarded(),true);
});
test('unchanged or unauthorized rotation is not a new assessment',async()=>{
 const f=draftFixture();f.p.assessmentComment.set('draft');await f.p.openAssessment(f.a);
 await f.p.openAssessment({...f.b,id:'foreign'});assert.equal(f.p.assessmentPerformance(),'a');assert.equal(f.p.assessmentComment(),'draft');
});
test('rotation change is blocked while saving',async()=>{
 const f=draftFixture();f.p.assessmentComment.set('draft');f.p.saving.set(true);
 await f.p.openAssessment(f.b);assert.equal(f.p.assessmentPerformance(),'a');assert.equal(f.confirmCount(),0);
});
test('forced promotion switch clears previous feedback and invalidates request',()=>{
 const f=draftFixture();f.p.assessmentComment.set('note a');f.changeScope();f.p.clearAssessment(true);
 assert.equal(f.p.assessmentComment(),'');assert.equal(f.p.assessmentPerformance(),'');assert.equal(f.p.assessmentRequestId,'');assert.equal(f.p.assessmentDiscarded(),true);
});
test('actor switch during confirmation cannot apply old rotation selection',async()=>{
 const f=draftFixture();f.p.assessmentComment.set('note a');f.waitConfirmation();const pending=f.p.openAssessment(f.b);
 f.changeScope();f.p.clearAssessment(true);f.finishConfirmation(true);await pending;
 assert.equal(f.p.assessmentPerformance(),'');assert.equal(f.p.assessmentComment(),'');
});
test('readonly users cannot open the assessment editor',async()=>{
 const f=draftFixture();f.p.clearAssessment();f.p.detail.set({canEvaluate:false,performances:[f.b]});
 await f.p.openAssessment(f.b);assert.equal(f.p.assessmentPerformance(),'');assert.equal(f.confirmCount(),0);
});
test('driving feedback fields are nested in the selected rotation, not in an independent session editor',()=>{
 const h=read('src/app/features/session-execution/session-execution.component.html');
 const driving=read('src/app/features/driving/driving.component.html');
 assert.match(h,/assessmentPerformance\(\)===row.id && data.canEvaluate && row.endedAtUtc/);
 for(const field of ["assessmentPositive","assessmentDifficulty","assessmentNextGoal","assessmentComment"]) assert.ok(h.includes('[ngModel]="'+field+'()"'));
 assert.doesNotMatch(driving,/driving-information-|\(click\)="save\(\)"/);
 assert.match(h,/assessmentDiscarded\(\)/);
});
function availabilityFixture(){let user={userId:'a',organizationId:'org'},allowed=true,result=Promise.resolve({enabled:true});const urls=[];const {DrivingModuleAvailabilityService}=load('core/access/driving-module-availability.service.ts',{'@angular/common/http':{HttpClient:{get:url=>{urls.push(url);return result}}},'rxjs':{firstValueFrom:x=>x},'../../environments/environment':{environment:{apiBaseUrl:'https://test.invalid'}},'./access-policy.service':{AccessPolicyService:{can:p=>allowed&&p==='driving.view'}},'../workspace/workspace-context.service':{WorkspaceContextService:{organization:()=>({apiId:'org'})}},'../session/session.service':{SessionService:{session:()=>user}}});return {svc:new DrivingModuleAvailabilityService(),urls,setResult:x=>result=x,setUser:x=>user=x,setPermission:x=>allowed=x};}
test('module availability uses persisted driving status with active identity',async()=>{const f=availabilityFixture();assert.equal(await f.svc.check(),true);assert.equal(f.urls[0],'https://test.invalid/api/v1/learning/organizations/org/modules/driving/status');await f.svc.refresh();assert.equal(f.svc.isEnabledForCurrentOrganization(),true);f.setResult(Promise.resolve({enabled:false}));await f.svc.refresh();assert.equal(f.svc.isEnabledForCurrentOrganization(),false);});
test('unavailable status and foreign tenant or absent permission are denied',async()=>{const f=availabilityFixture();assert.equal(await f.svc.check('foreign'),false);f.setPermission(false);assert.equal(await f.svc.check(),false);assert.equal(f.urls.length,0);f.setPermission(true);f.setResult(Promise.reject(Error('403')));assert.equal(await f.svc.check(),false);});
test('late response after logout or tenant change cannot grant module access',async()=>{for(const actor of [null,{userId:'a',organizationId:'other'},{userId:'b',organizationId:'org'}]){const f=availabilityFixture();let resolve;f.setResult(new Promise(r=>resolve=r));const result=f.svc.check();f.setUser(actor);resolve({enabled:true});assert.equal(await result,false);}});
test('route and menu consult module flag, both admin forms refresh after writes',()=>{const routes=read('src/app/app.routes.ts');assert.match(routes,/path: "conduite",\s*canActivate: \[roleGuard, drivingModuleGuard\]/);assert.match(read('src/app/layout/app-shell/app-shell.component.ts'),/item\.path !== "\/conduite" \|\| this\.drivingAvailability\.isEnabledForCurrentOrganization\(\)/);for(const file of ['features/administration/administration.component.ts','core/administration/administration.component.ts'])assert.match(read('src/app/'+file),/this\.lastDto = dto;[\s\S]*await this\.drivingAvailability\.refresh\(organizationId\)/);});
test('translated discard messages are available in FR and EN',()=>{for(const l of ['fr','en']){const d=JSON.parse(read(`public/i18n/${l}.json`));for(const key of ['confirmDiscard','discarded'])assert.equal(typeof d.drivingSession.draft[key],'string');}});
