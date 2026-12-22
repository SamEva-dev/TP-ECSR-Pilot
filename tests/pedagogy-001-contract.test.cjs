const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = f => fs.readFileSync(path.join(root,f), 'utf8');
const web = f => read('TP-ECSR-Pilot/src/app/'+f);
const api = f => read('PedagoraPilotAPI/src/'+f);
test('tutor: no referential requests without capability; default path is dedicated', () => {
  const store = web('core/api-data/referential-api-store.service.ts');
  assert.match(store, /if \(user && allowed\) void this.reload/);
  assert.match(store, /if \(!this.canRead\(\)\)/);
  assert.match(web('core/access/access-policy.service.ts'), /permission === "home.view" && this.isDedicatedTutor\(\)/);
});
test('session start is authenticated, uses existing contextual checks and backend status', () => {
  assert.match(api('PedagoraPilot.Api/Controllers/TrainingSessionsController.cs'), /HttpPost\("\{id:guid\}\/start"\), HasPermission\(PedagoraPilotPermissionCodes.Sessions.Manage\)/);
  const handler = api('PedagoraPilot.Application/Training/Delivery/TrainingDeliveryHandlers.cs').split('class StartTrainingSessionCommandHandler')[1].split('class CompleteTrainingSessionCommandHandler')[0];
  assert.match(handler, /EnsureAsync.*manage: true/);
  assert.match(handler, /EnsureTrainerAssignmentAsync/);
  assert.match(handler, /EnsureOrganizationScope\(entity.OrganizationId, currentUser\)/);
  assert.match(handler, /EnsureTrainerCanManage\(entity, currentUser\)/);
  assert.match(handler, /SessionExecutionAccess\.EnsureCanExecuteAsync\(entity, currentUser, memberRoles, trainerAssignments, ct\)/);
  assert.match(handler, /if \(entity.Status == TrainingSessionStatus.Planned\)[\s\S]*?TrainingSessionScheduleGuard\.EnsureStartWindow\(entity, DateTimeOffset.UtcNow\);[\s\S]*?TrainingSessionScheduleGuard\.EnsureActiveSessionAvailableAsync[\s\S]*?entity\.RecordStart\(currentUser.UserId!\.Value, currentUser.DisplayName \?\? currentUser.Email \?\? currentUser.UserId!\.Value\.ToString\("D"\), DateTimeOffset.UtcNow\)/);
  assert.match(handler, /else if \(entity.Status != TrainingSessionStatus.InProgress\) throw new ConflictApplicationException\("SESSION_CANNOT_START"\)/);
  assert.match(web('features/sessions/sessions.component.ts'), /row.status === filter/);
});
test('agreement derives owner and scope server-side, uses storage scanner and marks available', () => {
  const h = api('PedagoraPilot.Application/Documents/DocumentHandlers.cs');
  assert.match(h, /x.AuthGateUserId == current.UserId.Value/);
  assert.match(h, /OwnerId = enrollment.Id.Value/);
  assert.match(h, /EnsureCanManageTargetAsync\(cohort.SiteId/);
  assert.match(h, /securityScanner.ScanAsync/);
  assert.match(h, /agreementPeriod.SetDocument\(agreementItem.Id, WorkplaceDocumentStatus.Available/);
});
test('stage badges are server-derived from configured referential requirement', () => {
  const r = api('PedagoraPilot.Infrastructure/Persistence/Repositories/ReportingReadRepository.cs');
  assert.match(r, /requirements.Placements.Any\(x => x.Mandatory\)/);
  assert.match(r, /StageState: stageState/);
  assert.match(web('core/api-data/student-api-store.service.ts'), /stageState: summary\?\.stageState/);
});
test('competency evaluation uses the active user and API rather than a local-only state', () => {
  assert.match(web('features/skills/skills.component.ts'), /this.learning.evaluateCompetency\(enrollment, criterion/);
  assert.match(api('PedagoraPilot.Application/Learning/Progress/LearningProgressHandlers.cs'), /record.Evaluate\(level, r.Score, r.Comment, current.UserId, current.DisplayName/);
});
test('all additions to pedagogy translations exist in both languages', () => {
  const fr = JSON.parse(read('TP-ECSR-Pilot/public/i18n/fr.json')).pedagogy;
  const en = JSON.parse(read('TP-ECSR-Pilot/public/i18n/en.json')).pedagogy;
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(fr.stage).sort(), Object.keys(en.stage).sort());
});
