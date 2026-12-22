const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'../src/app');
function signal(initial){let v=initial;const f=()=>v;f.set=x=>{v=x};f.update=fn=>f.set(fn(v));f.asReadonly=()=>f;return f;}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};}
const cache=new Map();
function compile(file){if(!cache.has(file)){const source=fs.readFileSync(path.join(root,file),'utf8');const compiled=ts.transpileModule(source,{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});assert.deepEqual(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);cache.set(file,compiled.outputText)}return cache.get(file)}
function load(file, mocks={}){
 const effects=[]; const modules={
 '@angular/core':{Injectable:()=>c=>c,Component:()=>c=>c,inject:x=>x,signal,computed:f=>f,effect:f=>effects.push(f),untracked:f=>f(),ChangeDetectionStrategy:{OnPush:0},HostListener:()=>()=>{}},
 'rxjs':{firstValueFrom:x=>Promise.resolve(x)},
 '../training-delivery/paris-time':{PARIS_ZONE:'Europe/Paris',parisInstant:(d,t)=>`${d}T${t}:00.000Z`},
 '../errors/api-error-code':{apiErrorCode:()=>''},
 ...mocks};
 const m={exports:{}};new Function('exports','module','require',compile(file))(m.exports,m,n=>{if(modules[n])return modules[n];throw new Error(`unexpected module ${n}`)});
 return {exports:m.exports,effects};
}
const noop=()=>{};
const notifications={error:noop};
const realtime={start:async()=>{},lastEvent:()=>null};

const realParis=load('core/training-delivery/paris-time.ts').exports;
const realErrors=load('core/errors/api-error-code.ts').exports;
function attendanceFixture(){
 const row={id:'s',status:'planned',cohortId:'c',startsAtUtc:'2027-03-16T09:00:00Z',endsAtUtc:'2027-03-16T11:00:00Z'};
 const sheet={sessionId:'s',expectedMinutes:120,entries:[{enrollmentId:'a',firstName:'QA',lastName:'A',status:'pending'},{enrollmentId:'b',firstName:'QA',lastName:'B',status:'pending'}]};
 const calls=[];const notices=[];const api={getAttendance:async()=>sheet,saveAttendance:async(id,body)=>{calls.push({id,body});return sheet}};
 const m=load('core/api-data/attendance-api-store.service.ts',{
 '../training-delivery/paris-time':realParis,'../errors/api-error-code':realErrors,
 '../session/session.service':{SessionService:{session:()=>({userId:'a',organizationId:'org',permissions:['attendance.manage']})}},'../workspace/workspace-context.service':{WorkspaceContextService:{selection:()=>({organizationId:'org',cohortId:'c'}),contextCohorts:()=>[{apiId:'c'}],remoteWorkspaceLoaded:()=>true}},'../training-delivery/training-delivery-api.service':{TrainingDeliveryApiService:api},'../notifications/application-notification.service':{ApplicationNotificationService:{error:(...a)=>notices.push(a)}},'../realtime/realtime.service':{RealtimeService:realtime},'../i18n/translate.service':{TranslateService:{locale:()=> 'fr'}},'./training-session-api-store.service':{TrainingSessionApiStoreService:{apiSessions:()=>[row],cohortName:()=>''}}});
 const store=new m.exports.AttendanceApiStoreService();store.setRequestedSessionId('s');store.sheetSignal.set(sheet);
 const student=(id,status,arrival='',departure='',duration=0)=>({id,status,arrival,departure,duration,comment:'',addToCatchup:true});
 return {store,calls,notices,student,api};
}
test('attendance rejects incomplete late entry with exact learner and no POST',async()=>{const f=attendanceFixture();assert.equal(await f.store.save([f.student('a','present','','',2),f.student('b','late','10:20','')]),false);assert.equal(f.calls.length,0);assert.deepEqual(f.store.saveValidation(),{key:'productionQa.attendance.ATTENDANCE_TIME_PAIR_REQUIRED',enrollmentId:'b'})});
test('attendance accepts present and late 10:20–12:00 on Paris time',async()=>{const f=attendanceFixture();assert.equal(await f.store.save([f.student('a','present','','',2),f.student('b','late','10:20','12:00',1.67)]),true);assert.equal(f.calls.length,1);const entries=f.calls[0].body.entries;assert.equal(entries[0].presentMinutes,120);assert.equal(entries[1].presentMinutes,100);assert.equal(entries[1].arrivalAtUtc,'2027-03-16T09:20:00.000Z');assert.equal(entries[1].departureAtUtc,'2027-03-16T11:00:00.000Z');assert.equal(f.store.saveValidation(),null)});
test('attendance rejects clock outside planned slot',async()=>{const f=attendanceFixture();assert.equal(await f.store.save([f.student('a','late','11:30','12:30',1)]),false);assert.equal(f.calls.length,0);assert.equal(f.store.saveValidation().key,'productionQa.attendance.ATTENDANCE_OUTSIDE_SESSION')});
test('attendance rejects a late status with arrival at exact start',async()=>{const f=attendanceFixture();assert.equal(await f.store.save([f.student('a','late','10:00','12:00',2)]),false);assert.equal(f.calls.length,0);assert.equal(f.store.saveValidation().key,'productionQa.attendance.ATTENDANCE_LATE_ARRIVAL_INVALID')});
test('attendance known API rejection is translated and not tied to unrelated row',async()=>{const f=attendanceFixture();f.api.saveAttendance=async()=>{throw {error:{code:'ATTENDANCE_DURATION_MISMATCH'}}};assert.equal(await f.store.save([f.student('a','present','','',2)]),false);assert.deepEqual(f.store.saveValidation(),{key:'productionQa.attendance.ATTENDANCE_DURATION_MISMATCH',enrollmentId:''})});
function workplaceFixture(cohort={id:'cohort',apiId:'c',referentialVersionId:'r'}){
 const calls=[];const notices=[];const workspace={selection:()=>({organizationId:'org',cohortId:cohort?.id??''}),remoteWorkspaceLoaded:()=>true,cohort:()=>cohort,site:()=>null,program:()=>null,sites:()=>[],contextCohorts:()=>cohort?[cohort]:[]};
 const api={createPeriod:async payload=>{calls.push(payload);throw {error:{code:'WORKPLACE_PERIOD_OVERLAP'}}},getPeriods:async()=>[],getLearners:async()=>[{enrollmentId:'a'}],getPeriodTypes:async()=>['STAGE']};
 const m=load('core/api-data/workplace-api-store.service.ts',{'../errors/api-error-code':realErrors,'../access/access-policy.service':{AccessPolicyService:{}},'../workplace/workplace-api.service':{WorkplaceApiService:api},'../students/student-profile-api.service':{StudentProfileApiService:{}},'../workspace/workspace-context.service':{WorkspaceContextService:workspace},'../session/session.service':{SessionService:{session:()=>({userId:'a',organizationId:'org',permissions:['internships.manage']}),role:()=> 'formateur'}},'../notifications/application-notification.service':{ApplicationNotificationService:{error:(...a)=>notices.push(a)}},'../realtime/realtime.service':{RealtimeService:realtime}});
 const store=new m.exports.WorkplaceApiStoreService();store.learnersSignal.set([{enrollmentId:'a'}]);
 return {store,calls,api,value:{studentId:'a',company:'Test',city:'Nice',tutor:'QA',startDate:'2027-03-22',endDate:'2027-03-23',plannedHours:14}};
}
test('stage broad context is rejected explicitly instead of generic creation failure',async()=>{const f=workplaceFixture(null);assert.equal(await f.store.create(f.value),null);assert.equal(f.calls.length,0);assert.equal(f.store.createError(),'productionQa.chooseCohort')});
test('stage unknown referential type load blocks creation instead of guessing STAGE',async()=>{const f=workplaceFixture();f.store.typesError.set(true);assert.equal(await f.store.create(f.value),null);assert.equal(f.calls.length,0);assert.equal(f.store.createError(),'productionQa.rosterUnavailable')});
test('stage actual API rejection preserves exact known error',async()=>{const f=workplaceFixture();assert.equal(await f.store.create(f.value),null);assert.equal(f.calls.length,1);assert.equal(f.store.createError(),'productionQa.stage.WORKPLACE_PERIOD_OVERLAP')});
test('authorized manager gets actual period types without a hardcoded direction role',async()=>{const f=workplaceFixture();assert.equal(await f.store.loadContext('c','r','formateur',0),true);assert.deepEqual(f.store.periodTypes(),['STAGE']);assert.equal(f.store.loadError(),false)});
test('failed roster GET is not masked by successful empty periods',async()=>{const f=workplaceFixture();f.api.getLearners=async()=>{throw Error('offline')};assert.equal(await f.store.loadContext('c','r','formateur',0),false);assert.equal(f.store.loadError(),true);assert.equal(f.store.students().length,0)});
function rosterFixture(name,className){const api={cohortLearners:async()=>[{enrollmentId:'a',cohortId:'c',firstName:'Alice',lastName:'QA'},{enrollmentId:'b',cohortId:'other',firstName:'Bob'},{cohortId:'c'}],competencyDefinitions:async()=>[],topics:async()=>[]};const m=load(`core/api-data/${name}-api-store.service.ts`,{'../reporting/reporting-api.service':{ReportingApiService:{}},'../models/topic-followup':load('core/models/topic-followup.ts').exports,'../students/student-profile-api.service':{StudentProfileApiService:api},'../workspace/workspace-context.service':{WorkspaceContextService:{selection:()=>({}),cohort:()=>({apiId:'c'})}},'../session/session.service':{SessionService:{role:()=> 'direction',session:()=>({permissions:[]})}},'../notifications/application-notification.service':{ApplicationNotificationService:notifications},'../access/pedagora-access-api.service':{PedagoraAccessApiService:{}},'../realtime/realtime.service':{RealtimeService:realtime},'./training-session-api-store.service':{TrainingSessionApiStoreService:{}}});return new m.exports[className]()}
test('driving roster does not accept a mismatched cohort or empty enrollment ID',async()=>{const s=rosterFixture('driving','DrivingApiStoreService');await s.loadContext('c','r',false,0);assert.deepEqual(s.students().map(x=>x.id),['a'])});
test('sheets roster does not accept enrollment from outside requested cohort',async()=>{const s=rosterFixture('sheets','SheetsApiStoreService');s.loadTopics=async()=>{};await s.loadLearners(['c'],false,0);assert.deepEqual(s.students().map(x=>x.id),['a'])});
test('all three raw translations and new validation messages exist in both languages',()=>{for(const lang of ['fr','en']){const d=JSON.parse(fs.readFileSync(path.join(__dirname,`../public/i18n/${lang}.json`),'utf8'));assert.ok(d.planning.real.trainerScheduleConflict);assert.ok(d.internships.s09.emailInvitation);assert.ok(d.certification.qa30.noSessionInCohort);for(const key of ['ATTENDANCE_TIME_PAIR_REQUIRED','ATTENDANCE_OUTSIDE_SESSION','ATTENDANCE_DURATION_MISMATCH'])assert.ok(d.productionQa.attendance[key]);for(const key of ['WORKPLACE_PERIOD_OVERLAP','WORKPLACE_ENROLLMENT_NOT_ELIGIBLE'])assert.ok(d.productionQa.stage[key]);}});
test('cohort selection only commits an accessible candidate in current scope',()=>{const src=fs.readFileSync(path.join(root,'core/workspace/workspace-context.service.ts'),'utf8');const method=src.match(/  selectContextCohort\(cohortId: string\): void \{([\s\S]*?)\n  \}/);assert.ok(method);const pick=new Function('cohortId',method[1]);const commits=[];const stub={remoteWorkspaceLoaded:()=>true,contextCohorts:()=>[{id:'allowed'}],selectionFromCohort:id=>({cohortId:id,level:'cohort'}),isSelectionAccessible:()=>true,commit:s=>commits.push(s)};pick.call(stub,'foreign');assert.equal(commits.length,0);pick.call(stub,'allowed');assert.equal(commits[0].cohortId,'allowed');stub.isSelectionAccessible=()=>false;pick.call(stub,'allowed');assert.equal(commits.length,1)});
