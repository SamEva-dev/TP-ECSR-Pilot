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
test('R5: shared execution remains allowed but closing, cancellation and release require ownership or direction',()=>{
 const delivery=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs');
 for(const name of ['StartTrainingSessionCommandHandler','CompleteTrainingSessionCommandHandler','CancelTrainingSessionCommandHandler','ReleaseSessionParticipantCommandHandler']){
   const section=delivery.split('public sealed class '+name)[1].split('public sealed class ')[0];
   assert.match(section,/TrainingSessionContextualAccess\.EnsureAsync/);
   assert.match(section,/EnsureTrainerAssignmentAsync/);
   if(name.startsWith('Start')) assert.match(section,/SessionExecutionAccess\.EnsureCanExecuteAsync/);
   else {assert.match(section,/SessionExecutionAccess\.EnsureCanEndLifecycleAsync/);assert.doesNotMatch(section,/SessionExecutionAccess\.EnsureCanExecuteAsync/);}
 }
});
test('R4: active reservations by learner and trainer, not cohort, for both mutations',()=>{
 const guard=api('PedagoraPilot.Application/Training/Delivery/TrainingSessionScheduleGuard.cs');
 assert.match(guard,/e.LearnerProfileId/);
 assert.equal((guard.match(/session.Status == TrainingSessionStatus.Planned \|\| session.Status == TrainingSessionStatus.InProgress/g)||[]).length,2);
 assert.match(guard,/SESSION_LEARNER_SCHEDULE_CONFLICT/);
 assert.doesNotMatch(guard,/SESSION_COHORT_SCHEDULE_CONFLICT/);
 const delivery=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs');
 assert.equal((delivery.match(/TrainingSessionScheduleGuard.EnsureParticipantsAvailableAsync/g)||[]).length,2);
 const commands=api('PedagoraPilot.Application/Training/Delivery/TrainingSessionCommands.cs');
 assert.match(commands,/StartTrainingSessionCommand\(TrainingSessionId Id\) : ICommand<TrainingSessionDto>, ISerializableTransactionalRequest/);
 assert.match(commands,/CreateTrainingSessionCommand[^\n]*ISerializableTransactionalRequest/);
 assert.match(commands,/UpdateTrainingSessionCommand[^\n]*ISerializableTransactionalRequest/);
});
test('R3A: deterministic timer cap and trace, expiry applied before commands',()=>{
 assert.match(domain,/PerformanceLimit = TimeSpan.FromHours\(3\)/);
 assert.match(domain,/EndedAtUtc = row.StartedAtUtc \+ PerformanceLimit, EndedAutomatically = true/);
 assert.match(domain,/EndedByName = NormalizeOptional\(actorName, 200\)/);
 assert.match(handler,/EffectivePerformances\(DateTimeOffset.UtcNow\)/);
 assert.match(handler,/s.ExpirePerformances\(DateTimeOffset.UtcNow\)/);
 const delivery=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs');
 assert.match(delivery,/entity.ExpirePerformances\(DateTimeOffset.UtcNow\);[\s\S]*?entity.RecordEnd\(false/);
});
test('R3A: trainer identity derives from connected session, status filter applies to all',()=>{
 const ts=web('features/sessions/sessions.component.ts');
 const html=web('features/sessions/sessions.component.html');
 const store=web('core/api-data/training-session-api-store.service.ts');
 assert.match(ts,/const filter = this.ownSessionFilter\(\)/);
 assert.match(ts,/this.canAssignTrainer\(\) \? this.trainer : this.actorSession.session\(\)\?\.userId/);
 assert.match(html,/readonly \[value\]="connectedTrainerName\(\)"/);
 assert.match(store,/assignTrainer \? request.trainerAuthGateUserId : user/);
 assert.match(store,/sessionErrorKey/);
 assert.match(web("core/training-delivery/session-error-key.ts"),/SESSION_LEARNER_SCHEDULE_CONFLICT/);
});
test('R3A: authenticated shell changes locale without reauthentication',()=>{
 const ts=web('layout/app-shell/app-shell.component.ts');
 const html=web('layout/app-shell/app-shell.component.html');
 assert.match(ts,/this.translate.setLocale\(this.translate.locale\(\) === "fr" \? "en" : "fr"\)/);
 assert.match(html,/\(click\)="toggleLanguage\(\)"/);
 assert.match(html,/translate.locale\(\).toUpperCase\(\)/);
});

test('R3B: completed presentation confirms pending attendance without overriding manual status',()=>{
 assert.match(handler,/p.Kind != "presentation"/);
 assert.match(handler,/p.EndedAutomatically/);
 assert.match(handler,/entry.Status == AttendanceStatus.Pending/);
 assert.match(handler,/Math.Min\(minutes,sheet.ExpectedMinutes\)/);
 assert.match(handler,/if \(!alreadyEnded\)/);
});
test('R3B: selected topic and canonical competency assessment are synchronized',()=>{
 assert.match(handler,/if \(p.TopicId.HasValue\)/);
 assert.match(handler,/row.RecordPresentation/);
 assert.match(handler,/IsLatestPresentation/);
 assert.match(handler,/TopicProgressStatus.Validated : TopicProgressStatus.Presented/);
 assert.match(handler,/row.ApplyPresentationAssessment/);
 assert.match(handler,/child.ParentId == d.Id/);
});
test('R3B: shared attendance retains contextual and execution authorization',()=>{
 const delivery=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs');
 const section=delivery.split('public sealed class SaveAttendanceCommandHandler')[1].split('public sealed class ')[0];
 assert.match(section,/TrainingSessionContextualAccess.EnsureAsync/);
 assert.match(section,/Attendance.Manage/);
 assert.match(section,/SessionExecutionAccess.EnsureCanExecuteAsync/);
 assert.match(section,/allowed.Contains\(enrollmentId\)/);
 assert.match(section,/SetAttendanceComment/);
 assert.match(web('core/api-data/attendance-api-store.service.ts'),/row.organizationId===actor.organizationId && scopedIds.includes\(row.cohortId\)/);
});
test('R3B: individual history and duration are visible from skills, sheets and dossier',()=>{
 for (const component of ['skills/skills.component.html','sheets/sheets.component.html','students/student-detail/student-detail.component.html'])
   assert.match(web('features/'+component),/app-learner-performance-history/);
 assert.match(api('PedagoraPilot.Infrastructure/Persistence/Repositories/ReportingReadRepository.cs'),/progress\?\.PresentationDurationMinutes/);
});
test('R3C: driving uses a single editor with linked rotation evaluation and read-only legacy history',()=>{
 const driving=web('features/driving/driving.component.html');
 const ts=web('features/driving/driving.component.ts');
 assert.equal((driving.match(/<app-session-execution/g)||[]).length,1);
 assert.doesNotMatch(driving,/driving-information-|\(click\)="save\(\)"/);
 assert.doesNotMatch(ts,/store\.record\(/);
 assert.match(driving,/visibleHistory\(\)/);
 assert.match(driving,/sendDailySelection\(\)/);
 assert.match(driving,/cohortSelected\)="store.useExecutionCohort/);
});
test('R3C: driving projection shares the assessment identity and canonical competency mutation',()=>{
 assert.match(handler,/p.Kind == "driving" && s.Type == TrainingSessionType.Driving/);
 assert.match(handler,/DrivingEvaluation.Create\(s.OrganizationId, e.Id, definition.Id, s.Id/);
 assert.match(handler,/new DrivingEvaluationId\(feedback.Id\)/);
 assert.match(handler,/await drivingEvaluations.AddAsync\(evaluation, ct\)/);
 assert.equal((handler.match(/record.Evaluate\(level,null,r.Request.Comment,actor,name,now\)/g)||[]).length,1);
 assert.match(handler,/p.Assessments.Any\(x=>x.Id==r.Request.AssessmentId\)/);
 assert.match(api('PedagoraPilot.Application/Learning/Progress/LearningProgressHandlers.cs'),/DRIVING_USE_SESSION_EXECUTION/);
});
test('R3C: driving feedback scoped to completed rotation and student; old assessment remains valid',()=>{
 assert.match(domain,/!row.EndedAtUtc.HasValue/);
 assert.match(domain,/Positive = NormalizeOptional\(assessment.Positive, 2000\)/);
 assert.match(handler,/e.OrganizationId!=s.OrganizationId \|\| e.CohortId!=s.CohortId/);
 assert.match(handler,/PedagoraPilotPermissionCodes.Skills.Evaluate/);
 const ts=web('features/session-execution/session-execution.component.ts');
 assert.match(ts,/row.kind==="driving" \? \{positive:this.assessmentPositive\(\)/);
 assert.match(ts,/confirmAssessmentChange/);
 assert.match(ts,/key===this.contextKey\(\) && performance===this.assessmentPerformance\(\)/);
});
test('R3C: planning opens existing scoped session and formateur uses own identity',()=>{
 assert.match(web('features/planning/planning.component.html'),/routerLink="\/conduite"\s*\[queryParams\]="\{sessionId: event.id, cohortId: drivingCohortId\(event.id\)\}"/);
 const ts=web('features/session-execution/session-execution.component.ts');
 assert.match(ts,/this.cohorts\(\).find\(c=>c.apiId===this.requestedCohortId\(\)\)/);
 assert.match(ts,/requested \? this.requestedSessionId\(\) : ""/);
 assert.match(ts,/this.canAssignDrivingTrainer\(\)/);
 assert.match(ts,/this.session.session\(\)!.userId/);
 assert.match(web('features/session-execution/session-execution.component.html'),/readonly \[value\]="connectedTrainerName\(\)"/);
});
test('R3C: all new translation keys are present in both locales',()=>{
 for(const lang of ['fr','en']){
  const d=JSON.parse(read('TP-ECSR-Pilot/public/i18n/'+lang+'.json'));
  for(const key of ['drivingUnifiedHint','drivingHistoryOnly','drivingStatusFilter','allStatuses','newRotation','startRotation','rotationHistory','drivingFeedback','drivingIndividualHistory','drivingHistoryHint','emptyDrivingHistory'])
   assert.ok(d.execution[key],lang+': '+key);
 }
});

test('R4: runtime checks actual learner and teacher across sessions in a serializable command',()=>{
 const guard=api('PedagoraPilot.Application/Training/Delivery/TrainingSessionScheduleGuard.cs');
 assert.match(handler,/BeginSessionPerformanceCommand[^\n]*ISerializableTransactionalRequest/);
 assert.match(handler,/TrainingSessionScheduleGuard.EnsurePerformanceAvailableAsync/);
 assert.match(guard,/s.OrganizationId == current.OrganizationId/);
 assert.match(guard,/s.Id != current.Id && s.Status == TrainingSessionStatus.InProgress/);
 assert.match(guard,/s.EffectivePerformances\(now\)/);
 assert.match(guard,/x.Performance.StartedBy == actor/);
 assert.match(guard,/PERFORMANCE_LEARNER_BUSY/);
 assert.match(guard,/PERFORMANCE_TRAINER_BUSY/);
 assert.match(guard,/requested.Overlaps\(PerformanceAudience/);
});
test('R4: time windows checked on API start, begin and planning writes',()=>{
 const guard=api('PedagoraPilot.Application/Training/Delivery/TrainingSessionScheduleGuard.cs');
 assert.match(guard,/start <= now && now < end/);
 assert.match(guard,/start < CurrentMinute\(now\)/);
 assert.match(handler,/EnsureStartWindow\(s, now\)/);
 const delivery=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs');
 assert.match(delivery,/EnsureStartWindow\(entity, DateTimeOffset.UtcNow\)/);
 assert.match(delivery,/EnsureActiveSessionAvailableAsync/);
 assert.equal((delivery.match(/EnsureCreationWindow/g)||[]).length,2);
});
test('R4: strict status filter and explicit driving participants',()=>{
 const ts=web('features/session-execution/session-execution.component.ts');
 const html=web('features/session-execution/session-execution.component.html');
 assert.match(ts,/this.sessions\(\).filter\(x=>status==="active"/);
 assert.doesNotMatch(ts,/x.status===this.drivingStatus\(\) \|\|/);
 assert.match(ts,/participantEnrollmentIds:this.driveWholeCohort\(\)\?undefined:this.driveParticipants\(\)/);
 assert.match(html,/changeStatusFilter\(\$event,filterSelect\)/);
 assert.match(html,/driveLearners\(\)/);
 assert.match(html,/!driveAudienceValid\(\)/);
 assert.match(web('features/sessions/sessions.component.ts'),/participantEnrollmentIds: this.wholeCohort\(\) \? undefined : participants/);
});
test('R5: lifecycle reasons are persisted with actor and actual end, including overtime',()=>{
 const domain=api('PedagoraPilot.Domain/Training/Delivery/TrainingSession.cs');
 const controller=api('PedagoraPilot.Api/Controllers/TrainingSessionsController.cs');
 const delivery=api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs');
 assert.match(domain,/NormalizeRequired\(reason \?\? "", "SESSION_REASON_REQUIRED"/);
 assert.match(domain,/OvertimeSeconds = wasRunning \?/);
 assert.match(domain,/EndedBy = actor/);
 assert.match(controller,/request.Reason/);
 assert.match(delivery,/RecordEnd\(false, request.Reason/);
 assert.match(delivery,/RecordEnd\(true, request.Reason/);
});
test('R5: release preserves attendance and history and uses a scoped transactional command',()=>{
 const domain=api('PedagoraPilot.Domain/Training/Delivery/TrainingSession.cs');
 const commands=api('PedagoraPilot.Application/Training/Delivery/TrainingSessionCommands.cs');
 const attendance=api('PedagoraPilot.Domain/Training/Delivery/AttendanceSheet.cs');
 assert.match(domain,/ReadPerformances\(\).Any\(p => p.EnrollmentId == enrollment.Value/);
 assert.match(domain,/SetParticipants\(AudienceMode, eligible.Where/);
 assert.match(commands,/ReleaseSessionParticipantCommand.*ISerializableTransactionalRequest/);
 assert.match(attendance,/entry.Status != AttendanceStatus.Pending/);
});
test('R5: dashboard exposes cohort activity only and opens corresponding context',()=>{
 const home=web('features/home/home.component.ts');
 const html=web('features/home/home.component.html');
 assert.match(home,/x.hasActivePerformance/);
 assert.match(home,/selectContextCohort\(id\)/);
 assert.match(html,/activePromotions\(\)/);
 assert.match(html,/animate-ping/);
 const sessions=web('features/sessions/sessions.component.html');
 assert.doesNotMatch(sessions,/stgFix.workedCompetencies/);
});
test('R6: one atomic start, preparation does not start timer or mark status',()=>{
 const webTs=web('features/session-execution/session-execution.component.ts');
 const html=web('features/session-execution/session-execution.component.html');
 const room=web('features/sessions/sessions.component.html');
 assert.match(handler,/if \(s.Status == TrainingSessionStatus.Planned\)\s+await TrainingSessionScheduleGuard.EnsureActiveSessionAvailableAsync/);
 assert.match(handler,/if \(s.Status == TrainingSessionStatus.Planned\) s.RecordStart\(actor, actorName, now\);\s*s.BeginPerformance/);
 assert.match(webTs,/\["planned","inprogress"\].includes\(data.session.status\)/);
 assert.match(html,/execution.startSessionAndPerformance/);
 assert.doesNotMatch(html,/transition\('start'\)/);
 assert.doesNotMatch(room,/startSession\(session\)/);
});
test('R6: only actual timer initiator can manually stop, server enforces independently of UI',()=>{
 assert.match(handler,/running.StartedBy == current.UserId/);
 assert.match(handler,/if \(performance.StartedBy != current.UserId\)\s+throw new ForbiddenApplicationException\("PERFORMANCE_STOP_OWNER_ONLY"\)/);
 assert.match(domain,/row.StartedBy != actorId/);
 assert.match(web('features/session-execution/session-execution.component.html'),/execution.stopOwnerOnly/);
});
test('R6: reservation details restricted to requested enrollment, same cohort and driving view',()=>{
 const guard=api('PedagoraPilot.Application/Training/Delivery/TrainingSessionScheduleGuard.cs');
 assert.match(guard,/selectedIds.Contains\(e.EnrollmentId\)/);
 assert.match(guard,/other.Session.CohortId == cohort/);
 assert.match(guard,/other.Session.Type != TrainingSessionType.Driving \|\| canViewDriving/);
 assert.match(guard,/trainerName = visible \? other.Session.TrainerDisplayName : null/);
 assert.match(guard,/\["reservations"\] = conflicts/);
 const html=web('features/session-execution/session-execution.component.html');
 assert.match(html,/toggleReservation\(learner.id\)/);
 assert.match(html,/selectedReservations\(\)/);
});
