// Run with: node --test tests/access-fix-003-invitations-assignments.test.cjs
// Exercises the actual component methods and policy with deterministic Angular/HTTP doubles.
// This is not a browser or database test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const signal = value => { const s = () => value; s.set = v => { value = v; }; s.update = f => { value = f(value); }; return s; };
const modules = new Map();
function load(file) {
  const js = ts.transpileModule(read(file), { fileName: file, reportDiagnostics: true, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, experimentalDecorators: true,
  }});
  assert.deepEqual(js.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error), []);
  const m = { exports: {} };
  new Function('require', 'exports', 'module', js.outputText)(name => {
    if (name === '@angular/core') return { Component: () => c => c, Injectable: () => c => c, ChangeDetectionStrategy: { OnPush: 0 } };
    if (name === 'rxjs') return { firstValueFrom: value => Promise.resolve(value) };
    if (name.endsWith('/api-error-code')) return modules.get('errors');
    if (name.endsWith('/assignment-policy')) return modules.get('policy');
    return {};
  }, m.exports, m);
  return m.exports;
}
modules.set('errors', load('src/app/core/errors/api-error-code.ts'));
modules.set('policy', load('src/app/features/access/assignment-policy.ts'));
const policy = modules.get('policy');
const Component = load('src/app/features/access/access.component.ts').AccessComponent;
const Drawer = load('src/app/features/access/access-assignment-drawer/access-assignment-drawer.component.ts').AccessAssignmentDrawerComponent;
const ORG = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const INV = '44444444-4444-4444-8444-444444444444';
const SITE = '55555555-5555-4555-8555-555555555555';
const PROGRAM = '66666666-6666-4666-8666-666666666666';
const COHORT = '77777777-7777-4777-8777-777777777777';
const ROW = '88888888-8888-4888-8888-888888888888';
const OTHER = '99999999-9999-4999-8999-999999999999';
const context = `${ORG}:${ACTOR}`;
const email = 'app-moto-07@example.test';
const enrollment = { id: ROW, userId: USER, organizationId: ORG, siteId: SITE, programId: PROGRAM, cohortId: COHORT,
  role: 'student', scope: 'cohort', active: true };
const request = { id: '', userId: USER, organizationId: 'org', siteId: 'site', programId: 'program', cohortId: 'moto-b', role: 'student', scope: 'cohort', active: true };
const active = (extra = {}) => ({ id: USER, email, firstName: 'QA', lastName: 'Moto', role: 'student', access: 'active', isInvitation: false,
  assignments: [], permissions: [], ...extra });
const invitation = (extra = {}) => active({ id: INV, access: 'invited', isInvitation: true, invitationCohortId: COHORT, qaRecoveryAvailable: true, ...extra });
const toApi = a => ({ ...a, primaryRole: `PedagoraPilot.${a.role === 'student' ? 'Student' : a.role === 'trainer' ? 'Trainer' : 'PedagogicalManager'}`,
  roles: [], status: a.access === 'active' ? 'Active' : a.access === 'invited' ? 'Invited' : 'Suspended' });
function fixture(options = {}) {
  const c = Object.create(Component.prototype);
  const current = options.account ?? active();
  let ctx = context;
  const calls = { add: [], remove: [], recovery: [], list: [], students: 0, reload: 0 };
  const org = { id: 'org', apiId: ORG };
  const site = { id: 'site', apiId: SITE };
  const program = { id: 'program', apiId: PROGRAM };
  const cohort = { id: 'moto-b', apiId: COHORT, programId: 'program', status: 'active' };
  const workspace = { organization: () => org, organizations: () => [org], site: () => site, sites: () => [site], program: () => program,
    cohort: () => cohort, sitePrograms: id => id === site.id ? [program] : [],
    siteCohorts: id => id === site.id ? [cohort, { id: 'closed', apiId: OTHER, programId: 'program', status: 'completed' },
      { id: 'foreign-program', apiId: OTHER, programId: 'other', status: 'active' }] : [] };
  c.workspace = workspace;
  c.ownershipContext = () => ctx;
  c.accountListContext = signal(context); c.ownershipListContext = signal(context);
  c.assignmentDrawerTarget = signal(null); c.assignmentSnapshot = signal(null);
  c.assignmentDrawerAccount = () => c.assignmentDrawerTarget()?.context === ctx ? c.assignmentSnapshot() : null;
  c.assignmentDrawerOpen = signal(false); c.assignmentBusy = signal(false); c.assignmentNeedsRefresh = signal(false);
  c.assignmentFeedback = signal(''); c.uncertainAssignmentTargets = new Set();
  c.selectedId = signal(''); c.accounts = signal([current]); c.loadSequence = 0;
  c.accessPolicy = { can: () => options.manage !== false };
  c.confirmation = { ask: async () => global.window.confirm() };
  c.translate = { instant: key => key };
  c.studentStore = { reload: async () => { calls.students++; return true; } };
  c.reload = async () => { calls.reload++; };
  c.api = {
    addAssignment: async (id, body) => { calls.add.push({ id, body }); return options.add ? options.add() : enrollment; },
    removeAssignment: async (id, row) => { calls.remove.push({ id, row }); if (options.remove) await options.remove(); },
    recoverQaInvitation: async id => { calls.recovery.push(id); return options.recovery ? options.recovery() : { invitationId: INV, userId: USER, status: 'Accepted' }; },
    list: async (page, search, size) => { calls.list.push({ page, search, size }); const rows = options.read ? await options.read() : [active({ assignments: [enrollment] })];
      return { items: rows.map(toApi), page: 1, totalCount: rows.length, pageSize: 100 }; },
  };
  c.openAssignments(current);
  return { c, calls, workspace, setContext: next => { ctx = next; } };
}
function drawerFixture(options = {}) {
  const { workspace } = fixture();
  const d = Object.create(Drawer.prototype);
  const emitted = [];
  d.workspace = workspace; d.account = signal(options.account ?? active()); d.busy = signal(false);
  d.needsRefresh = signal(false); d.writeAllowed = signal(true); d.feedback = signal(''); d.showCreate = signal(true);
  d.scope = 'cohort'; d.organizationId = 'org'; d.siteId = 'site'; d.programId = 'program'; d.cohortId = 'moto-b'; d.examSessionId = '';
  d.assignmentAdded = { emit: value => emitted.push(value) };
  return { d, emitted };
}
test('pending invitation is not a member: drawer refuses any assignment and stays explanatory', () => {
  const { d, emitted } = drawerFixture({ account: invitation() });
  assert.equal(d.blockReason(), 'access.assignments.pendingAcceptance'); assert.equal(d.canAdd(), false); d.add();
  assert.equal(emitted.length, 0); assert.equal(d.canRecoverQa(), true);
});
test('only cohort business assignments are proposed, not IAM scopes', () => {
  const { d } = drawerFixture();
  assert.deepEqual(d.scopeOptions(), ['cohort']);
  d.account.set(active({ role: 'jury' })); assert.deepEqual(d.scopeOptions(), []); assert.equal(d.canAdd(), false);
  d.account.set(active({ role: 'trainer' })); assert.deepEqual(d.scopeOptions(), ['cohort']);
});
test('closed and other-program cohorts are excluded; switching program requires a choice', () => {
  const { d } = drawerFixture(); assert.deepEqual(d.cohorts().map(x => x.id), ['moto-b']);
  d.onProgramChange(); assert.equal(d.cohortId, ''); assert.equal(d.canAdd(), false);
});
test('drawer does not close the form merely because it emitted a submission', () => {
  const { d, emitted } = drawerFixture(); assert.equal(d.canAdd(), true); d.add();
  assert.equal(emitted.length, 1); assert.equal(d.showCreate(), true);
});
test('duplicate active assignment blocks form submission', () => {
  const { d, emitted } = drawerFixture({ account: active({ assignments: [enrollment] }) });
  assert.equal(d.alreadyAssigned(), true); d.add(); assert.equal(emitted.length, 0);
});
test('pending invitation rejected by parent even if UI event is forged', async () => {
  const { c, calls } = fixture({ account: invitation() }); await c.addAssignment({ ...request, userId: INV });
  assert.equal(calls.add.length, 0); assert.equal(c.assignmentFeedback(), 'access.assignments.pendingAcceptance');
});
test('suspended account and pending role change cannot write', async () => {
  for (const account of [active({ access: 'suspended' }), active({ pendingRoleChange: 'Trainer' }), active({ accessLifecycleState: 'OwnershipTransferPending' })]) {
    const { c, calls } = fixture({ account }); await c.addAssignment(request); assert.equal(calls.add.length, 0);
  }
});
test('malformed target identity and wrong tenant are rejected before HTTP', async () => {
  const { c, calls } = fixture(); await c.addAssignment({ ...request, userId: OTHER });
  await c.addAssignment({ ...request, organizationId: OTHER }); assert.equal(calls.add.length, 0);
});
test('site/program/cohort mismatch and non-cohort scope are rejected', async () => {
  const { c, calls } = fixture(); await c.addAssignment({ ...request, cohortId: 'foreign-program' });
  await c.addAssignment({ ...request, scope: 'program' }); assert.equal(calls.add.length, 0);
});
test('valid assignment sends the canonical API request and confirms via a fresh exact-identity GET', async () => {
  const { c, calls } = fixture(); await c.addAssignment(request);
  assert.deepEqual(calls.add, [{ id: USER, body: { role: 'student', cohortId: COHORT } }]);
  assert.deepEqual(calls.list, [{ page: 1, search: email, size: 100 }]);
  assert.equal(c.assignmentFeedback(), 'access.assignments.saved'); assert.equal(c.assignmentNeedsRefresh(), false);
  assert.equal(c.assignmentDrawerAccount().assignments[0].id, ROW); assert.equal(calls.students, 1);
});
test('HTTP success without persisted assignment is not success and cannot be replayed automatically', async () => {
  const { c, calls } = fixture({ read: async () => [active()] }); await c.addAssignment(request);
  assert.equal(c.assignmentFeedback(), 'access.assignments.unconfirmed'); assert.equal(c.assignmentNeedsRefresh(), true);
  await c.addAssignment(request); assert.equal(calls.add.length, 1); assert.equal(calls.students, 0);
});
test('malformed or cross-tenant receipt cannot prove a save', async () => {
  const { c } = fixture({ add: async () => ({ ...enrollment, organizationId: OTHER }) }); await c.addAssignment(request);
  assert.equal(c.assignmentFeedback(), 'access.assignments.unconfirmed'); assert.equal(c.assignmentNeedsRefresh(), true);
});
test('persisted assignment with a different id does not match the POST receipt', async () => {
  const { c } = fixture({ read: async () => [active({ assignments: [{ ...enrollment, id: OTHER }] })] }); await c.addAssignment(request);
  assert.equal(c.assignmentFeedback(), 'access.assignments.unconfirmed');
});
test('capacity failure uses the translated inline error and preserves the refresh gate', async () => {
  const { c, calls } = fixture({ add: async () => { throw { code: 'COHORT_CAPACITY_REACHED', status: 409 }; } }); await c.addAssignment(request);
  assert.equal(c.assignmentFeedback(), 'access.assignments.cohortFull'); assert.equal(c.assignmentNeedsRefresh(), true);
  assert.equal(calls.list.length, 0);
});
test('network failure remains uncertain after close and reopen until a read-only refresh', async () => {
  const { c, calls } = fixture({ add: async () => { throw { status: 0 }; }, read: async () => [active()] });
  await c.addAssignment(request); c.closeAssignments(); c.openAssignments(c.accounts()[0]);
  assert.equal(c.assignmentNeedsRefresh(), true); await c.addAssignment(request); assert.equal(calls.add.length, 1);
  await c.refreshAssignments(); assert.equal(c.assignmentNeedsRefresh(), false); assert.equal(calls.list.length, 1);
});
test('duplicate submissions cannot trigger parallel writes', async () => {
  let resolve;
  const { c, calls } = fixture({ add: () => new Promise(r => { resolve = r; }) });
  const first = c.addAssignment(request); await c.addAssignment(request); assert.equal(calls.add.length, 1);
  resolve(enrollment); await first;
});
test('late mutation response after a tenant/actor change does not read or update the new context', async () => {
  let resolve;
  const { c, calls, setContext } = fixture({ add: () => new Promise(r => { resolve = r; }) });
  const p = c.addAssignment(request); setContext(`${OTHER}:${ACTOR}`); resolve(enrollment); await p;
  assert.equal(calls.list.length, 0); assert.equal(c.assignmentDrawerAccount(), null); assert.equal(calls.students, 0);
});
test('normal acceptance is recognized by exact email; invitation id is never used as active user id', async () => {
  const { c, calls } = fixture({ account: invitation() }); await c.refreshAssignments();
  assert.equal(c.assignmentDrawerAccount().id, USER); assert.equal(c.selectedId(), USER); assert.equal(calls.add.length, 0);
});
test('ambiguous identity after invitation disappearance does not select another account', async () => {
  const { c, calls } = fixture({ account: invitation(), read: async () => [active(), active({ id: OTHER })] });
  await c.refreshAssignments(); assert.equal(c.assignmentNeedsRefresh(), true); assert.equal(c.assignmentFeedback(), 'access.assignments.accountUnavailable');
  assert.equal(calls.add.length, 0);
});
test('a pending invitation that is still present takes precedence over an active identity with the same email', () => {
  const target = { context, id: INV, email, wasInvitation: true };
  assert.equal(policy.resolveAssignmentAccount(target, [active(), invitation()]).id, INV);
});
test('QA recovery requires an explicit confirmation and a server-offered action', async t => {
  const old = global.window; global.window = { confirm: () => false }; t.after(() => { global.window = old; });
  const { c, calls } = fixture({ account: invitation() }); await c.recoverQaInvitation(); assert.equal(calls.recovery.length, 0);
  global.window.confirm = () => true;
  const disabled = fixture({ account: invitation({ qaRecoveryAvailable: false }) }); await disabled.c.recoverQaInvitation(); assert.equal(disabled.calls.recovery.length, 0);
});
test('QA recovery targets the original invitation and confirms the original enrollment by GET', async t => {
  const old = global.window; global.window = { confirm: () => true }; t.after(() => { global.window = old; });
  const { c, calls } = fixture({ account: invitation() }); await c.recoverQaInvitation();
  assert.deepEqual(calls.recovery, [INV]); assert.equal(c.assignmentFeedback(), 'access.assignments.recoveryAccepted');
  assert.equal(c.assignmentDrawerAccount().id, USER); assert.equal(calls.add.length, 0); assert.equal(calls.students, 1);
});
test('QA recovery of an existing IAM identity is refused with original-link guidance', async t => {
  const old = global.window; global.window = { confirm: () => true }; t.after(() => { global.window = old; });
  const { c, calls } = fixture({ account: invitation(), recovery: async () => { throw { code: 'ACCESS_QA_RECOVERY_EXISTING_IDENTITY', status: 409 }; } });
  await c.recoverQaInvitation(); assert.equal(c.assignmentFeedback(), 'access.assignments.recoveryExistingIdentity');
  assert.equal(c.assignmentNeedsRefresh(), true); assert.equal(calls.add.length, 0);
});
test('QA response without original persisted enrollment never reports acceptance as confirmed', async t => {
  const old = global.window; global.window = { confirm: () => true }; t.after(() => { global.window = old; });
  const { c } = fixture({ account: invitation(), read: async () => [active()] }); await c.recoverQaInvitation();
  assert.equal(c.assignmentFeedback(), 'access.assignments.unconfirmed'); assert.equal(c.assignmentNeedsRefresh(), true);
});
test('removal is confirmed only when a still-active account no longer has the assignment', async () => {
  const good = fixture({ account: active({ assignments: [enrollment] }), read: async () => [active()] });
  await good.c.removeAssignment(ROW); assert.equal(good.c.assignmentFeedback(), 'access.assignments.removed');
  const bad = fixture({ account: active({ assignments: [enrollment] }), read: async () => [active({ access: 'suspended' })] });
  await bad.c.removeAssignment(ROW); assert.equal(bad.c.assignmentFeedback(), 'access.assignments.unconfirmed');
});
test('FR and EN contain all new assignment keys and both visible feedback and controls are wired', () => {
  const fr = JSON.parse(read('public/i18n/fr.json')).access.assignments;
  const en = JSON.parse(read('public/i18n/en.json')).access.assignments;
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
  const files = ['src/app/features/access/assignment-policy.ts', 'src/app/features/access/access.component.ts',
    'src/app/features/access/access.component.html', 'src/app/features/access/access-assignment-drawer/access-assignment-drawer.component.ts',
    'src/app/features/access/access-assignment-drawer/access-assignment-drawer.component.html'];
  for (const file of files) for (const m of read(file).matchAll(/['"]access\.assignments\.([A-Za-z][A-Za-z0-9]*)['"]/g)) {
    assert.equal(typeof fr[m[1]], 'string', `${file}: missing FR ${m[1]}`); assert.equal(typeof en[m[1]], 'string', `${file}: missing EN ${m[1]}`);
  }
  const html = read(files[4]); assert.match(html, /\[disabled\]="!canEdit\(\)"/); assert.match(html, /feedback\(\)/);
  assert.match(html, /refreshRequested\.emit\(\)/); assert.match(html, /qaRecoveryRequested\.emit\(\)/);
});


test('Viewer drawer permits a cohort assignment with the read_only role and never a trainer role', () => {
  const { d, emitted } = drawerFixture({ account: active({role: 'read_only'}) });
  assert.deepEqual(d.scopeOptions(), ['cohort']);
  assert.equal(d.blockReason(), ''); assert.equal(d.canAdd(), true); d.add();
  assert.equal(emitted.length, 1); assert.equal(emitted[0].role, 'read_only');
  assert.equal(emitted[0].scope, 'cohort');
});
test('Viewer confirmation rejects trainer receipts and cross-tenant rows', () => {
  const row = {...enrollment, role:'read_only'};
  const expected = {userId:USER, organizationId:ORG, siteId:SITE, programId:PROGRAM, cohortId:COHORT, role:'read_only'};
  assert.equal(policy.isAssignmentConfirmed(row,[row],expected),true);
  assert.equal(policy.isAssignmentConfirmed({...row,role:'trainer'},[row],expected),false);
  assert.equal(policy.isAssignmentConfirmed(row,[{...row,organizationId:OTHER}],expected),false);
});
test('Viewer cannot add a duplicate active cohort assignment or edit a pending invitation', () => {
  const {d} = drawerFixture({account:active({role:'read_only',assignments:[{...enrollment,role:'read_only'}]})});
  assert.equal(d.alreadyAssigned(),true); assert.equal(d.canAdd(),false);
  const pending = drawerFixture({account:invitation({role:'read_only'})});
  assert.equal(pending.d.canAdd(),false);
});


test('Viewer cannot use the existing mixed read/write permission switches', async () => {
  const c = Object.create(Component.prototype);
  c.selectedAccount = () => active({role:'read_only'});
  c.canManageAccount = () => true;
  let writes = 0;
  c.api = {setPermission: () => {writes++;}};
  await c.togglePermission('sessions');
  assert.equal(writes,0);
});
