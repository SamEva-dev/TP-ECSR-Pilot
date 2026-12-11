const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const storeFile='src/app/core/api-data/certification-api-store.service.ts';
const handlers=read('../PedagoraPilotAPI/src/PedagoraPilot.Application/Certification/CertificationHandlers.cs');
const actor=read('../PedagoraPilotAPI/src/PedagoraPilot.Application/Certification/CertificationActorAccess.cs');
function signal(initial){let v=initial;const f=()=>v;f.set=x=>v=x;f.update=fn=>f.set(fn(v));f.asReadonly=()=>f;return f;}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};}
const compiled=ts.transpileModule(read(storeFile),{reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}});
assert.deepEqual(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
const scheme={id:'scheme',status:'Published',steps:[{id:'step',title:'Step',unitId:'unit'}],units:[{id:'unit',title:'Unit'}]};
const exam={id:'exam',organizationId:'org',cohortId:'cohort',schemeId:'scheme',status:'InProgress',startsAtUtc:'2026-12-11T09:00:00Z',endsAtUtc:'2026-12-11T12:00:00Z'};
const candidate={id:'candidate',examSessionId:'exam',enrollmentId:'enrollment',status:'Eligible',eligible:true,decision:'Pending',firstName:'QA',lastName:'Learner',candidateNumber:'REF-01',assessments:[]};
function fixture(){
 let role='jury',user={userId:'jury-1',organizationId:'org',firstName:'QA',lastName:'Examiner'};
 const calls=[];const notices=[];
 const api={getMyJurySessions:async()=>[exam],getMyJurySchemes:async()=>[scheme],getMyJuryCandidates:async()=>[candidate],saveAssessmentBatch:async(id,body)=>{calls.push({id,body});return {...candidate,status:'InProgress',firstName:undefined,lastName:undefined,candidateNumber:undefined}}};
 const mocks={
  '@angular/core':{Injectable:()=>c=>c,inject:x=>x,signal,computed:f=>f,effect:()=>{},untracked:f=>f()},
  'rxjs':{firstValueFrom:x=>Promise.resolve(x)},'../errors/api-error-code':{apiErrorCode:()=>''},
  '../certification/certification-api.service':{CertificationApiService:api},
  '../workspace/workspace-context.service':{WorkspaceContextService:{remoteWorkspaceLoaded:()=>true,cohort:()=>({id:'c',apiId:'cohort'}),program:()=>null,site:()=>null}},
  './student-api-store.service':{StudentApiStoreService:{students:()=>[]}},
  '../students/student-profile-api.service':{StudentProfileApiService:{}},
  '../session/session.service':{SessionService:{role:()=>role,session:()=>user}},
  '../notifications/application-notification.service':{ApplicationNotificationService:{error:(...a)=>notices.push(a)}},
  '../realtime/realtime.service':{RealtimeService:{start:async()=>{},lastEvent:()=>null}},
 };
 const m={exports:{}};new Function('exports','module','require',compiled.outputText)(m.exports,m,n=>{if(mocks[n])return mocks[n];throw new Error(n)});
 const store=new m.exports.CertificationApiStoreService();
 return {store,api,calls,notices,setUser:u=>{user=u},setRole:r=>{role=r}};
}
test('jury candidate identity comes from the API, not an inaccessible student directory',async()=>{const f=fixture();assert.equal(await f.store.reload(),true);const c=f.store.candidates()[0];assert.equal(c.firstName,'QA');assert.equal(c.lastName,'Learner');assert.equal(c.candidateNumber,'REF-01')});
test('selected exam never uses another published scheme',async()=>{const f=fixture();f.api.getMyJurySchemes=async()=>[{...scheme,id:'other'}];await f.store.reload();assert.equal(f.store.scheme().id,'');assert.equal(await f.store.saveAssessments('candidate',{step:'satisfactory'},''),false);assert.equal(f.calls.length,0)});
test('failed jury context reload removes old dossiers and schemes',async()=>{const f=fixture();await f.store.reload();f.api.getMyJurySessions=async()=>{throw {status:403}};assert.equal(await f.store.reload(),false);assert.equal(f.store.loadError(),true);assert.deepEqual(f.store.candidates(),[]);assert.deepEqual(f.store.jurySessions(),[]);assert.equal(f.store.scheme().id,'')});
test('a removed pinned session never falls back to another session or dossier',async()=>{const f=fixture();await f.store.reload();await f.store.restoreJurySession('exam');f.api.getMyJurySessions=async()=>[{...exam,id:'other'}];assert.equal(await f.store.reload(),true);assert.equal(f.store.selectedJurySessionId(),'');assert.equal(f.store.examSession().id,'');assert.deepEqual(f.store.candidates(),[])});
test('candidate rows from a different exam are discarded',async()=>{const f=fixture();f.api.getMyJuryCandidates=async()=>[candidate,{...candidate,id:'foreign',examSessionId:'other'}];await f.store.reload();assert.deepEqual(f.store.candidates().map(x=>x.id),['candidate'])});
for(const status of ['Planned','Completed','Published','Cancelled'])test(`no write outside running exam: ${status}`,async()=>{const f=fixture();f.api.getMyJurySessions=async()=>[{...exam,status}];await f.store.reload();assert.equal(await f.store.saveAssessments('candidate',{step:'satisfactory'},''),false);assert.equal(f.calls.length,0)});
test('no assessment write for ineligible candidate',async()=>{const f=fixture();f.api.getMyJuryCandidates=async()=>[{...candidate,eligible:false}];await f.store.reload();assert.equal(await f.store.saveAssessments('candidate',{step:'satisfactory'},''),false);assert.equal(f.calls.length,0)});
test('no assessment write after finalization',async()=>{const f=fixture();f.api.getMyJuryCandidates=async()=>[{...candidate,status:'AssessmentsValidated'}];await f.store.reload();assert.equal(await f.store.saveAssessments('candidate',{step:'satisfactory'},''),false);assert.equal(f.calls.length,0)});
test('running eligible candidate can save; mutation response preserves the directory identity',async()=>{const f=fixture();await f.store.reload();const d=deferred();f.api.getMyJuryCandidates=()=>d.promise;const p=f.store.saveAssessments('candidate',{step:'satisfactory'},'');await Promise.resolve();await Promise.resolve();assert.equal(f.calls.length,1);assert.equal(f.store.rawCandidate('candidate').firstName,'QA');assert.equal(f.store.rawCandidate('candidate').candidateNumber,'REF-01');d.resolve([candidate]);assert.equal(await p,true)});
test('unauthorized save clears stale candidate dossier',async()=>{const f=fixture();await f.store.reload();f.api.saveAssessmentBatch=async()=>{throw {status:403}};assert.equal(await f.store.saveAssessments('candidate',{step:'satisfactory'},''),false);assert.deepEqual(f.store.candidates(),[]);assert.equal(f.store.loadError(),true)});
test('late candidate response from another identity is ignored even in the same organization',async()=>{const f=fixture();await f.store.reload();const d=deferred();f.api.getMyJuryCandidates=()=>d.promise;const p=f.store.selectSession('exam');f.setUser({userId:'jury-2',organizationId:'org'});d.resolve([candidate]);await p;assert.deepEqual(f.store.candidates(),[])});
test('late assessment response from another identity is not committed to the current store',async()=>{const f=fixture();await f.store.reload();const d=deferred();f.api.saveAssessmentBatch=()=>d.promise;const p=f.store.saveAssessments('candidate',{step:'satisfactory'},'');f.setUser({userId:'jury-2',organizationId:'org'});f.store.candidatesSignal.set([]);d.resolve({...candidate,status:'InProgress'});assert.equal(await p,false);assert.deepEqual(f.store.candidates(),[])});
test('pending outcome does not display as completed exam step',async()=>{const f=fixture();f.api.getMyJuryCandidates=async()=>[{...candidate,assessments:[{stepDefinitionId:'step',outcome:'Pending'}]}];await f.store.reload();assert.equal(f.store.candidates()[0].steps[0].status,'planned')});
test('backend assignment checks revalidate the active role and exam window',()=>{assert.match(actor,/HasActiveJuryRoleAsync[\s\S]*GetRoleCodesAsync\(organizationId, userId, ct\)/);assert.match(actor,/IsWithinJuryWindow\(session, DateTimeOffset.UtcNow, policy\)[\s\S]*HasActiveJuryRoleAsync\(members, session.OrganizationId, current.UserId.Value, ct\)[\s\S]*juries.Query\(false\)/);assert.match(handlers,/assignedSessions.Where\(x => window.Allows\(x, nowUtc\)\)/)});
test('backend requires an actively habilitated assigned jury before start',()=>{const start=handlers.slice(handlers.indexOf('public sealed class StartCertificationExamSessionCommandHandler'),handlers.indexOf('public sealed class RegisterCohortCandidatesCommandHandler'));assert.match(start,/foreach \(var juryId in assignedJuryIds\)[\s\S]*HasActiveJuryRoleAsync\(members, session.OrganizationId, juryId, ct\)[\s\S]*CertificationJuryRequiredToStart[\s\S]*session.Start\(\)/)});
test('both write handlers use canonical server-derived evaluator identity',()=>{assert.equal((handlers.match(/ResolveAssessmentAuthorAsync\(session, members, current, ct\)/g)||[]).length,2);assert.doesNotMatch(handlers,/RecordAssessment\(r.StepDefinitionId, r.JuryDisplayName|assessment.JuryDisplayName, outcome/);assert.match(actor,/GetByAuthGateUserAsync\(session.OrganizationId, current.UserId.Value, false, ct\)/)});
test('student results are redacted before publication and candidate identity is cohort scoped',()=>{assert.match(actor,/sessionStatus == CertificationExamSessionStatus.Published[\s\S]*candidate.Status == nameof\(CertificationCandidateStatus.Published\)/);assert.match(actor,/Decision = nameof\(CertificationDecision.Pending\)[\s\S]*DecisionComment = null[\s\S]*Assessments = Array.Empty/);assert.match(handlers,/enrollment.OrganizationId == session.OrganizationId[\s\S]*enrollment.CohortId == session.CohortId/);assert.match(handlers,/isStudent \? CertificationActorAccess.ApplyStudentResultVisibility\(dto, session.Status\) : dto/)});
test('publication is limited to the session tenant and a valid state',()=>{const publish=handlers.slice(handlers.indexOf('public sealed class PublishCertificationResultsCommandHandler'),handlers.indexOf('public sealed class AssignJuryCommandHandler'));assert.match(publish,/s.Status is not \(CertificationExamSessionStatus.InProgress or CertificationExamSessionStatus.Completed\)[\s\S]*x.ExamSessionId == s.Id && x.OrganizationId == s.OrganizationId[\s\S]*CertificationCandidateStatus.Completed[\s\S]*c.Publish\(\)/)});
test('UI disables jury edits when the session is not running or candidate is not eligible',()=>{const base='src/app/features/certification/candidate-certification/candidate-certification.component.';const component=read(base+'ts');const template=read(base+'html');assert.match(component,/evaluationAvailable = computed\([\s\S]*this.candidate\(\).ready && this.exam\(\).status === "running"/);assert.equal((template.match(/\[disabled\]="!evaluationAvailable\(\) \|\| store.saving\(\)"/g)||[]).length,4)});
