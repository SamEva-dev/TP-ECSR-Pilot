const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const base = path.join(__dirname, '..');
const component = fs.readFileSync(path.join(base, 'src/app/features/access/access.component.ts'), 'utf8');
const compiled = ts.transpileModule(component, { compilerOptions: { target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS, experimentalDecorators: true }, reportDiagnostics: true });
assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
const moduleStub = { exports: {} };
new Function('require', 'exports', 'module', compiled.outputText)(name => name === '@angular/core'
  ? { Component: () => value => value, ChangeDetectionStrategy: { OnPush: 0 } } : name === 'rxjs' ? { firstValueFrom: value => Promise.resolve(value) } : {},
  moduleStub.exports, moduleStub);
const Component = moduleStub.exports.AccessComponent;
const ORG = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const TARGET = '33333333-3333-4333-8333-333333333333';
const OLD = '44444444-4444-4444-8444-444444444444';
const CONTEXT = `${ORG}:${ACTOR}`;
const account = { id: TARGET, firstName: 'Test', lastName: 'Member' };
const role = 'PedagoraPilot.Trainer';
const signal = value => { const f = () => value; f.set = next => { value = next; }; return f; };
function fixture(t, options = {}) {
  const originalWindow = global.window;
  global.window = { confirm: () => options.confirm !== false };
  t.after(() => { if (originalWindow === undefined) delete global.window; else global.window = originalWindow; });
  const x = Object.create(Component.prototype);
  let context = CONTEXT, posts = [], preflight = { preflightPassed: true, transferEnabled: options.enabled ?? true,
    organizationId: ORG, previousOwnerUserId: ACTOR, newOwnerUserId: TARGET, expectedTargetRole: role,
    previousOwnerNextRole: 'PedagoraPilot.OrganizationDirection', newOwnerNextRole: 'PedagoraPilot.OrganizationAdministrator' };
  x.ownershipPreviewSequence = 0; x.ownershipOperationSequence = 0;
  x.ownershipPreview = signal(null); x.ownershipOperation = signal(null);
  x.ownershipContext = () => context; x.ownershipKey = a => `${context}:${a.id}:1`;
  x.canPreviewOwnership = () => true; x.selectedAccount = () => account;
  x.confirmation = { ask: async () => options.confirm !== false };
  x.translate = { instant: () => 'Confirm' }; x.notifications = { error: () => {} };
  x.api = { ownershipTransferPreflight: () => options.preview ? options.preview(preflight) : preflight,
    transferOwnership: async (target, id, expectedRole) => {
      posts.push({ target, id, expectedRole });
      if (options.fail) throw new Error('lost response');
      return { operationId: id, organizationId: ORG, previousOwnerUserId: ACTOR, newOwnerUserId: TARGET, state: 'Reserved' };
    }, latestOwnershipTransfer: async () => options.latest?.(posts) ?? null };
  return { x, posts, setContext: next => { context = next; }, setPreview: next => { preflight = { ...preflight, ...next }; } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('read-only preflight never enables POST', async t => {
  const { x, posts } = fixture(t, { enabled: false });
  await x.previewOwnershipTransfer(account); assert.equal(x.ownershipPreviewState(account), 'passed');
  assert.equal(x.ownershipTransferEnabled(account), false);
  await x.confirmOwnershipTransfer(account); assert.equal(posts.length, 0);
});
test('a preflight for another tenant is not accepted', async t => {
  const { x, setPreview } = fixture(t); setPreview({ organizationId: OLD });
  await x.previewOwnershipTransfer(account); assert.equal(x.ownershipPreviewState(account), 'review');
  assert.equal(x.canSubmitOwnership(account), false);
});
test('a preflight response after context switch is ignored', async t => {
  let resolve;
  const { x, setContext } = fixture(t, { preview: () => new Promise(r => { resolve = r; }) });
  const pending = x.previewOwnershipTransfer(account); setContext(`${OLD}:${ACTOR}`);
  resolve({ preflightPassed: true, transferEnabled: true, organizationId: ORG, previousOwnerUserId: ACTOR, newOwnerUserId: TARGET,
    expectedTargetRole: role, previousOwnerNextRole: 'PedagoraPilot.OrganizationDirection', newOwnerNextRole: 'PedagoraPilot.OrganizationAdministrator' });
  await pending; assert.equal(x.ownershipPreviewState(account), null);
});
test('cancelled confirmation never writes', async t => {
  const { x, posts } = fixture(t, { confirm: false }); await x.previewOwnershipTransfer(account);
  await x.confirmOwnershipTransfer(account); assert.equal(posts.length, 0);
});
test('accepted reservation is not a successful transfer and blocks duplicate POST', async t => {
  const { x, posts } = fixture(t); await x.previewOwnershipTransfer(account); await x.confirmOwnershipTransfer(account); await tick();
  assert.equal(posts.length, 1); assert.equal(posts[0].target, TARGET); assert.equal(posts[0].expectedRole, role);
  assert.match(posts[0].id, /^[0-9a-f-]{36}$/i); assert.equal(x.visibleOwnershipOperation().state, 'Reserved');
  await x.confirmOwnershipTransfer(account); assert.equal(posts.length, 1);
});
test('network failure is uncertain and never automatically posts a second operation', async t => {
  const { x, posts } = fixture(t, { fail: true }); await x.previewOwnershipTransfer(account); await x.confirmOwnershipTransfer(account); await tick();
  assert.equal(x.visibleOwnershipOperation().state, 'uncertain'); assert.equal(posts.length, 1);
  await x.confirmOwnershipTransfer(account); assert.equal(posts.length, 1);
});
test('an older completed operation does not resolve a new uncertain request', async t => {
  const { x } = fixture(t, { fail: true, latest: () => ({ operationId: OLD, organizationId: ORG, previousOwnerUserId: ACTOR, newOwnerUserId: TARGET, state: 'Completed' }) });
  await x.previewOwnershipTransfer(account); await x.confirmOwnershipTransfer(account); await tick();
  assert.equal(x.visibleOwnershipOperation().state, 'uncertain');
});
test('only a bound server status marks a request completed', async t => {
  const { x } = fixture(t, { latest: posts => ({ operationId: posts[0].id, organizationId: ORG, previousOwnerUserId: ACTOR, newOwnerUserId: TARGET, state: 'Completed' }) });
  await x.previewOwnershipTransfer(account); await x.confirmOwnershipTransfer(account); await tick();
  assert.equal(x.visibleOwnershipOperation().state, 'Completed');
});
test('status belonging to another tenant never becomes visible', async t => {
  const { x } = fixture(t, { latest: () => ({ operationId: OLD, organizationId: OLD, previousOwnerUserId: ACTOR, newOwnerUserId: TARGET, state: 'Completed' }) });
  await x.refreshOwnershipOperation(); assert.equal(x.visibleOwnershipOperation(), null);
});
test('French and English transfer status dictionaries have identical keys', () => {
  const dictionary = lang => JSON.parse(fs.readFileSync(path.join(base, 'public/i18n', `${lang}.json`), 'utf8')).access.ownership;
  assert.deepEqual(Object.keys(dictionary('fr')).sort(), Object.keys(dictionary('en')).sort());
  assert.deepEqual(Object.keys(dictionary('fr').operation).sort(), ['Cancelled', 'Completed', 'IamCommitted', 'Reserved', 'submitting', 'uncertain']);
  assert.deepEqual(Object.keys(dictionary('fr').operation).sort(), Object.keys(dictionary('en').operation).sort());
});
