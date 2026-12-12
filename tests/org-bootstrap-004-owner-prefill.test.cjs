const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '../../PedagoraPilotAPI/src', p), 'utf8');
const handler = read('PedagoraPilot.Application/Organizations/Provision/ProvisionOrganizationCommandHandler.cs');
const domain = read('PedagoraPilot.Domain/Organizations/Organization.cs');
const oidc = read('PedagoraPilot.Api/Controllers/OidcOrganizationRegistrationController.cs');
const authority = read('PedagoraPilot.Api/Services/OidcRegistrationAuthority.cs');
test('new organization persists verified owner manager and existing email', () => {
  assert.match(handler, /request\.Email, request\.Phone, managerName/);
  assert.match(domain, /ManagerName = NormalizeInitialManagerName\(managerName\)/);
  assert.match(domain, /OwnerEmail = ownerEmail/);
});
test('standard provisioning combines first and last names', () => {
  assert.match(handler, /new\[\] \{ request\.FirstName, request\.LastName \}/);
  assert.match(handler, /Select\(x => x\.Trim\(\)\)/);
});
test('direct OIDC uses verified full display name once', () => {
  assert.match(oidc, /VerifiedOwnerDisplayName: identity\.DisplayName/);
  assert.match(handler, /: request\.VerifiedOwnerDisplayName\.Trim\(\)/);
});
test('optional verified phone respects existing length limit', () => {
  assert.match(authority, /TryGetProperty\("phoneNumber"/);
  assert.match(authority, /Length: > 40/);
  assert.match(oidc, /identity\.Email, identity\.Phone, RequireNew: true/);
});
test('existing organization returns before any provisioning mutation', () => {
  const existing = handler.indexOf('if (existing is not null)');
  const mapped = handler.indexOf('ProvisionOrganizationResponse>(existing)');
  const add = handler.indexOf('_organizations.AddAsync');
  assert.ok(existing >= 0 && existing < mapped && mapped < add);
  assert.doesNotMatch(handler.slice(existing, mapped), /UpdateAdministration|AddAsync|ManagerName\s*=/);
});
test('manager name respects storage limit and missing address remains a prerequisite', () => {
  assert.match(domain, /name\.Length <= 160/);
  const policy = read('PedagoraPilot.Application/Organizations/Administration/OrganizationOnboarding.cs');
  assert.match(policy, /\("address", organization\.Address\)/);
  assert.match(policy, /\("managerName", organization\.ManagerName\)/);
});
