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
test('mutations require owner write scope, active roster and configured competency IDs',()=>{
 assert.match(handler,/EnsureCanManageCohortAsync/);
 assert.match(handler,/Sessions.AssignTrainer/);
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
