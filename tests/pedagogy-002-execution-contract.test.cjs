const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const api=f=>read('PedagoraPilotAPI/src/'+f);
const web=f=>read('TP-ECSR-Pilot/src/app/'+f);
const handler=api('PedagoraPilot.Application/Training/Delivery/SessionExecutionHandlers.cs');
const domain=api('PedagoraPilot.Domain/Training/Delivery/TrainingSession.cs');
test('execution has scoped read surface, student self projection and trainer assignment',()=>{
 assert.match(handler,/current.OrganizationId != organizationId/);
 assert.match(handler,/EnsureCanViewCohortAsync/);
 assert.match(handler,/EnsureTrainerAssignmentAsync/);
 assert.match(handler,/StudentSessionAccess.EnsureParticipant/);
 assert.match(handler,/p.EnrollmentId == own.Value.Value/);
 assert.match(handler,/Project\(p\) with \{ Observation = null \}/);
 assert.match(handler,/e.OrganizationId!=s.OrganizationId \|\| e.CohortId!=s.CohortId/);
});
test('mutations require scoped execution rights, active roster and configured competency IDs',()=>{
 assert.match(handler,/EnsureCanManageCohortAsync/);
 assert.match(api("PedagoraPilot.Application/Training/Delivery/SessionExecutionAccess.cs"),/Sessions.AssignTrainer/);
 assert.match(handler,/Driving.Manage/);
 assert.match(handler,/ResolveEligibleEnrollmentIdsAsync/);
 assert.match(handler,/selected.Length != ids.Length/);
 assert.match(handler,/topic.ReferentialVersionId != c.ReferentialVersionId/);
});
test('persistent timer uses aggregate and server UTC, no automatic completion while running',()=>{
 assert.match(domain,/PerformancesJson = JsonSerializer.Serialize\(rows\)/);
 assert.match(domain,/rows.Any\(x => x.EndedAtUtc is null\)/);
 assert.match(domain,/EndedAtUtc = now.ToUniversalTime\(\)/);
 assert.match(domain,/PERFORMANCE_SESSION_STRUCTURE_LOCKED/);
 assert.match(handler,/s.EndPerformance\(r.PerformanceId,current.UserId!.Value,DateTimeOffset.UtcNow/);
 assert.match(api('PedagoraPilot.Infrastructure/Persistence/Configurations/TrainingSessionConfiguration.cs'),/Property\(x => x.PerformancesJson\).HasColumnType\("jsonb"\)/);
 assert.match(api('PedagoraPilot.Infrastructure/Persistence/Configurations/TrainingSessionConfiguration.cs'),/Version\).IsConcurrencyToken/);
});
test('assessment appends history and updates canonical learner competency in same command',()=>{
 assert.match(domain,/Assessments = row.Assessments.Append/);
 assert.match(handler,/Skills.Evaluate/);
 assert.match(handler,/s.AppendPerformanceAssessment/);
 assert.match(handler,/record.Evaluate\(level,null,r.Request.Comment,actor,name,now\)/);
});
test('session execution UI connected to sessions, driving, and learner dossier',()=>{
 assert.match(web('features/sessions/sessions.component.html'),/<app-session-execution #execution/);
 assert.match(web('features/driving/driving.component.html'),/<app-session-execution \[drivingOnly\]="true"/);
 assert.match(web('features/students/student-detail/student-detail.component.html'),/<app-learner-performance-history/);
 const ts=web('features/session-execution/session-execution.component.ts');
 assert.match(ts,/Date.parse\(row.serverNowUtc\)-Date.now\(\)/);
 assert.match(ts,/this.api.begin/);assert.match(ts,/this.api.end/);assert.match(ts,/this.api.assess/);
 assert.match(ts,/key!==this.contextKey\(\)/);assert.match(ts,/this.sessionStore.create/);
});
test('migration and FR/EN translations exist',()=>{
 const m='PedagoraPilot.Infrastructure/Persistence/Migrations/PedagoraPilot/';
 assert.match(api(m+'20261217160000_AddSessionPerformances.cs'),/SESSION_PERFORMANCES_ROLLBACK_REQUIRES_RECONCILIATION/);
 assert.match(api(m+'PedagoraPilotDbContextModelSnapshot.cs'),/Property<string>\("PerformancesJson"\)/);
 const fr=JSON.parse(read('TP-ECSR-Pilot/public/i18n/fr.json')).execution;
 const en=JSON.parse(read('TP-ECSR-Pilot/public/i18n/en.json')).execution;
 assert.deepEqual(Object.keys(fr).sort(),Object.keys(en).sort());
 assert.deepEqual(Object.keys(fr.kind).sort(),Object.keys(en.kind).sort());
});
test('R1: lecture starts with scheduled topic and no individual enrollment or competency',()=>{
 const ts=web('features/session-execution/session-execution.component.ts');
 assert.match(ts,/session\?\.type==="presentation" \? "presentation" : session\?\.type==="evaluation" \? "practice" : "lecture"/);
 assert.match(ts,/this\.theme\.set\(session\?\.title \?\? ""\)/);
 assert.match(ts,/if\(initial\)this\.resetDraft\(row\.session\)/);
 assert.match(ts,/this\.draftSessionId !== row\.session\.id/);
 assert.match(ts,/if\(this\.kind\(\)!=="lecture"\)\{/);
 assert.match(ts,/enrollmentId:this\.kind\(\)==="lecture"\?null:this\.enrollment\(\)/);
 assert.match(ts,/data\.learners\.some\(learner=>learner\.id===this\.enrollment\(\)\)/);
});
test('R1: staff roster follows attendance eligibility; student historical access remains scoped',()=>{
 const roster=handler.slice(handler.indexOf('private async Task<ExecutionLearnerChoice[]> Roster'),handler.indexOf('private async Task<SessionExecutionDto> Detail'));
 assert.match(roster,/ResolveEligibleEnrollmentIdsAsync\(s, enrollments, ct\)/);
 assert.match(roster,/ids\.Contains\(x\.Id\) && x\.OrganizationId == s\.OrganizationId/);
 assert.doesNotMatch(roster,/StudentSessionAccess\.IsParticipant/);
 const eligibility=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs').split('internal static async Task<EnrollmentId[]> ResolveEligibleEnrollmentIdsAsync')[1].split('internal static async Task<AttendanceSheetDto>')[0];
 assert.match(eligibility,/x\.CohortId == session\.CohortId && x\.Status == EnrollmentStatus\.Active/);
 assert.match(eligibility,/selected\.Contains\(x\.Id\)/);
 assert.match(handler,/canManage \? await Roster\(s,ct\) : \[\]/);
 assert.match(handler,/StudentSessionAccess\.EnsureParticipant/);
 assert.match(handler,/\(!Self \|\| StudentSessionAccess\.IsParticipant\(s,e\)\)/);
 const html=web('features/session-execution/session-execution.component.html');
 assert.match(html,/@if \(data\.canManage\) \{\s*<div[^>]*>\s*<h3[^>]*>\{\{ "execution.roster"/);
 assert.match(html,/@if \(beginBlocker\(\)\)/);
});

test('R2: trainer assigned to cohort can execute a peer session without scheduling grants',()=>{
 const policy=api('PedagoraPilot.Application/Training/Delivery/SessionExecutionAccess.cs');
 assert.match(policy,/current\.HasPermission\(PedagoraPilotPermissionCodes\.Sessions\.Manage\)/);
 assert.match(policy,/LearnerSelfAccess\.Applies\(current\)/);
 assert.match(policy,/current\.OrganizationId != session\.OrganizationId/);
 assert.match(policy,/members\.GetRoleCodesAsync\(session\.OrganizationId, userId, ct\)/);
 assert.match(policy,/!roles\.Contains\("PedagoraPilot.Trainer"\)/);
 assert.match(policy,/assignments\.GetByUserAndCohortAsync\(session\.OrganizationId, userId, session\.CohortId, false, ct\)/);
 assert.match(policy,/assignment\?\.IsActive != true/);
 assert.match(policy,/Driving\.Manage/);
 const canManage=handler.split('private async Task<bool> CanManage')[1].split('private async Task EnsureManage')[0];
 assert.match(canManage,/EnsureCanManageCohortAsync/);
 assert.match(canManage,/SessionExecutionAccess\.EnsureCanExecuteAsync/);
 assert.doesNotMatch(canManage,/EnsureTrainerCanManage|TrainerAuthGateUserId/);
 assert.match(handler,/CanOpenAttendance = canManage && SessionExecutionAccess\.CanOpenAttendance/);
 assert.match(web('features/session-execution/session-execution.component.html'),/data\.canManage && data\.canOpenAttendance && canAttendance\(\)/);
});
test('R2: start and complete may use shared execution rights, not update or cancel',()=>{
 const delivery=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs');
 for(const name of ['StartTrainingSessionCommandHandler','CompleteTrainingSessionCommandHandler']){
   const section=delivery.split('public sealed class '+name)[1].split('public sealed class ')[0];
   assert.match(section,/TrainingSessionContextualAccess\.EnsureAsync/);
   assert.match(section,/EnsureTrainerAssignmentAsync/);
   assert.match(section,/SessionExecutionAccess\.EnsureCanExecuteAsync/);
 }
 for(const name of ['UpdateTrainingSessionCommandHandler','CancelTrainingSessionCommandHandler','SaveAttendanceCommandHandler']){
   const section=delivery.split('public sealed class '+name)[1].split('public sealed class ')[0];
   assert.match(section,/EnsureTrainerCanManage/);
   assert.doesNotMatch(section,/SessionExecutionAccess\.EnsureCanExecuteAsync/);
 }
});
