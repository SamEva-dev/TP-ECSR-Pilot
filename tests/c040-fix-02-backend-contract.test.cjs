const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../PedagoraPilotAPI/src');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const backfill = read('PedagoraPilot.Infrastructure/Access/StudentMemberProjectionBackfillService.cs');
const tutor = read('PedagoraPilot.Application/Workplace/WorkplaceTutorHandlers.cs');
test('backfill isolates each identity and persists within its transaction', () => {
  assert.match(backfill,/foreach \(var id in ids\)[\s\S]*?CreateAsyncScope\(\)[\s\S]*?ExecuteInSerializableTransactionAsync[\s\S]*?SaveChangesAsync\(ct\)/);
  assert.match(backfill,/catch \(Exception ex\)[\s\S]*?reconciliation failed for member/);
});
test('backfill rechecks active membership and skips already linked learners', () => {
  assert.match(backfill,/x\.Id == id && x\.IsActive/);
  assert.match(backfill,/x\.PendingRoleChangeTo == null && x\.PendingRoleChangeFrom == null/);
  assert.match(backfill,/learner\?\.AuthGateUserId == student\.AuthGateUserId\) return false/);
  assert.match(backfill,/student\.FirstName, student\.LastName, null, ct: ct/);
});
test('tutor token cannot bypass incompatible current local role', () => {
  assert.match(tutor,/var dedicated = current\.Roles\.Contains\(PedagoraPilotRoleCodes\.InternshipTutor\)\s*&& current\.HasPermission\(permission\) && roleCodes\.Count == 1\s*&& roleCodes\.Contains\(PedagoraPilotRoleCodes\.InternshipTutor, StringComparer\.OrdinalIgnoreCase\)/);
  assert.match(tutor,/var roleCodes = await members\.GetRoleCodesAsync\(organizationId, userId, ct\)/);
  assert.match(tutor,/var staff = roleCodes\.Any\(r => current\.Roles\.Contains\(r\) && r is\s*\(PedagoraPilotRoleCodes\.Trainer or PedagoraPilotRoleCodes\.PedagogicalManager or\s*PedagoraPilotRoleCodes\.OrganizationAdministrator or PedagoraPilotRoleCodes\.OrganizationDirection or\s*PedagoraPilotRoleCodes\.SiteDirection\)\)/);
  assert.doesNotMatch(tutor,/current\.HasPermission\(permission\) && roleCodes\.Count == 0/);
  assert.match(tutor,/roleCodes\.Any\(r => current\.Roles\.Contains\(r\)/);
  assert.match(tutor,/if \(!dedicated && !staff\)/);
  assert.match(tutor,/member\.PendingRoleChangeFrom is not null \|\| member\.PendingRoleChangeTo is not null/);
});
test('assigned period and tenant remain required for writes', () => {
  assert.match(tutor,/HasActiveAssignmentAsync\(orgId, id, userId, ct\)/);
  assert.match(tutor,/p\.Id == new WorkplacePeriodId\(id\) && p\.OrganizationId == orgId/);
});
