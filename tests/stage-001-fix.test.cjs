const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const backend = p => read('../PedagoraPilotAPI/src/' + p);
const { internshipStudentChoices, selectedInternshipStudent, filterInternshipPeriods } =
  require('../src/app/features/internships/internship-student-filter.ts');

test('student filter uses IDs, not names; all periods remain accessible', () => {
  const periods = [{id:'1',studentId:'a',studentName:'Alex'}, {id:'2',studentId:'a',studentName:'Alex'},
    {id:'3',studentId:'b',studentName:'Alex'}];
  assert.equal(internshipStudentChoices(periods).length,2);
  assert.deepEqual(filterInternshipPeriods(periods,'a').map(p=>p.id),['1','2']);
  assert.deepEqual(filterInternshipPeriods(periods,''),periods);
  assert.equal(selectedInternshipStudent({cohort:'c',id:'a'},'d',internshipStudentChoices(periods)), '');
  assert.equal(selectedInternshipStudent({cohort:'c',id:'a'},'c',[]), '');
  assert.equal(selectedInternshipStudent({cohort:'c',id:'a'},'c',internshipStudentChoices(periods)), 'a');
});
test('tutor role is represented separately and not editable through broad permission panel', () => {
  const account = read('src/app/features/access/access.component.ts');
  assert.match(account,/value === "pedagorapilot.internshiptutor" \|\| value === "internship_tutor"\)\) return "internship_tutor"/);
  assert.match(account,/selected.role === "internship_tutor"\) return/);
  const api = backend('PedagoraPilot.Api/Controllers/AccessController.cs');
  assert.match(api,/IsReadOnlyOnly\(targetRoles\) \|\| EffectiveProductGrantPolicy.HasInternshipTutor\(targetRoles\)/);
  assert.match(api,/IsReadOnlyOnly\(localRoles\) \|\| EffectiveProductGrantPolicy.HasInternshipTutor\(localRoles\)/);
});
test('OIDC uses the locally verified tutor role and Legacy preserves verified roles', () => {
  const oidc = backend('PedagoraPilot.Api/Middleware/OidcBusinessContextMiddleware.cs');
  assert.match(oidc,/IsInternshipTutorOnly\(roles\)\)\s*claims.AddRange\(roles.Select/);
  const legacy = backend('PedagoraPilot.Api/Middleware/ActiveWorkspaceAuthorizationMiddleware.cs');
  assert.match(legacy,/claims.AddRange\(roles.Select/);
  const policy = read('src/app/core/access/access-policy.service.ts');
  assert.match(policy,/this.isDedicatedTutor\(\) && this.canOpenTutorWorkspace\(\)\) return "\/mes-stages-tuteur"/);
});
test('tutor API still filters by live assignment and active membership', () => {
  const handlers = backend('PedagoraPilot.Application/Workplace/WorkplaceTutorHandlers.cs');
  assert.match(handlers,/RequireActiveMemberAsync\(current, members, false, ct\)/);
  assert.match(handlers,/GetActivePeriodIdsAsync\(organizationId, userId, ct\)/);
  assert.match(handlers,/HasActiveAssignmentAsync\(orgId, id, userId, ct\)/);
});
test('FR and EN provide the new role, filter and permission labels', () => {
  for(const lang of ['fr','en']) {
    const d = JSON.parse(read('public/i18n/'+lang+'.json'));
    assert.ok(d.access.roles.internship_tutor);
    assert.ok(d.access.permissions.items.tutorViewAssigned.title);
    assert.ok(d.access.permissions.items.tutorEvaluateAssigned.title);
    assert.ok(d.access.permissions.tutorHint);
    assert.ok(d.access.permissions.tutorUnavailable);
    assert.ok(d.internships.filter.student);
    assert.ok(d.tutorWorkspace.forbidden);
  }
});
