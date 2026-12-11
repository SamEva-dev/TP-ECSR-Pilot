const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const product = path.resolve(__dirname, '../../PedagoraPilotAPI/src');
const auth = path.resolve(__dirname, '../../../AuthGate/src');
const ui = path.resolve(__dirname, '..');
const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');
const command = read(product, 'PedagoraPilot.Application/Access/Invitations/AccessInvitationCommands.cs');
const invitation = read(product, 'PedagoraPilot.Domain/Access/AccessInvitation.cs');
const member = read(product, 'PedagoraPilot.Domain/Access/OrganizationMember.cs');
const processor = read(product, 'PedagoraPilot.Infrastructure/Access/AccessInvitationProcessor.cs');
const repositories = read(product, 'PedagoraPilot.Infrastructure/Persistence/Repositories/AccessRepositories.cs');
const sync = read(product, 'PedagoraPilot.Application/Access/Members/SyncOrganizationMemberCommand.cs');
const iam = read(auth, 'AuthGate.Auth/Controllers/InternalApplicationAccessController.cs');
const receipt = read(auth, 'AuthGate.Auth.Infrastructure/Persistence/Configurations/ApplicationMembershipReactivationReceiptConfiguration.cs');
const identity = read(product, 'PedagoraPilot.Infrastructure/Identity/AuthGateApplicationIdentityAccess.cs');
const deps = read(product, 'PedagoraPilot.Infrastructure/Access/ReinvitationBusinessGuard.cs');
const api = read(product, 'PedagoraPilot.Api/Controllers/AccessController.cs');

test('creation binds tenant/email and uses a privileged, remote revoked-state preflight', () => {
  assert.match(command,/AcquireCreationLockAsync\(organizationId, email, ct\)/);
  assert.match(command,/x\.OrganizationId == organizationId && x\.Email\.ToLower\(\) == email/);
  assert.match(command,/previousMember is \{ IsActive: true \}/);
  assert.match(command,/Access\.PrivilegedManage/);
  assert.match(command,/ValidateReinvitationAsync\(organizationId, current\.UserId\.Value,/);
  assert.match(command,/invitation\.BindReinvitation\(previousMember\)/);
  assert.match(identity,/target\.MembershipStatus != "Revoked"/);
  assert.match(identity,/target\.UserId != targetId/);
});
test('bound invitation cannot be applied to a different identity, tenant or member generation', () => {
  assert.match(invitation,/member\.OrganizationId == OrganizationId/);
  assert.match(invitation,/member\.AuthGateUserId == ReinvitedAuthGateUserId\.Value/);
  assert.match(invitation,/member\.Version == ReinvitedMemberVersion\.Value/);
  assert.match(member,/!IsActive && AccessLifecycleState is \(null or "Revoked"\)/);
  assert.match(member,/verifiedAuthGateUserId != AuthGateUserId/);
});
test('processing and uncertain reinvitations block duplicates, destructive cancellation and stale sync', () => {
  assert.match(repositories,/x\.Status == AccessInvitationStatus\.Processing \|\|/);
  assert.match(repositories,/x\.ReinvitedAuthGateUserId != null && x\.LastAttemptAtUtc != null && x\.Status != AccessInvitationStatus\.Accepted/);
  assert.match(command,/persisted\.ReinvitedAuthGateUserId\.HasValue && persisted\.LastAttemptAtUtc\.HasValue/);
  assert.match(sync,/x\.ReinvitedAuthGateUserId == request\.AuthGateUserId/);
  assert.match(api,/HasUnresolvedReinvitationAsync/);
});
test('existing identity accepts with the real authenticated subject and no password reset', () => {
  assert.match(processor,/authenticatedSubject != invitation\.ReinvitedAuthGateUserId/);
  assert.match(processor,/invitation\.ReinvitedAuthGateUserId\.HasValue \? null : password/);
  assert.match(api,/processor\.AcceptAsync\(body\.Token, body\.Password, authenticatedEmail, ct, authenticatedSubject\)/);
  assert.match(processor,/ReactivationOperationId: invitation\.ReinvitedAuthGateUserId\.HasValue \? invitation\.Id\.Value : null/);
});
test('AuthGate refuses suspension recovery and requires explicit subject/operation', () => {
  assert.match(iam,/request\.ReactivationOperationId == Guid\.Empty/);
  assert.match(iam,/!request\.ExpectedOidcSubject\.HasValue/);
  assert.match(iam,/scopedExisting\.Status != "Revoked"/);
  assert.match(iam,/membership\.Status != "Revoked"/);
  assert.match(iam,/RevokedMembershipReactivationPolicy\.CanStart\(scopedExisting\?\.Status, legacy\?\.Status\)/);
});
test('receipt is application-scoped and replay only returns an existing active grant', () => {
  assert.match(receipt,/builder\.HasKey\(x => new \{ x\.ApplicationCode, x\.OperationId \}\)/);
  assert.match(iam,/receipt\.Matches\(application\.ClientId, application\.ApplicationCode, org, user\.Id, requestedRole\)/);
  assert.match(iam,/RevokedMembershipReactivationPolicy\.CanReplay/);
  assert.match(iam,/db\.Set<ApplicationMembershipReactivationReceipt>\(\)\.Add/);
  assert.match(iam,/await db\.SaveChangesAsync\(ct\);[\s\S]*?await transaction\.CommitAsync\(ct\);/);
});
test('old overrides and business scopes are reset only for the selected tenant', () => {
  assert.match(iam,/x\.ApplicationCode == application\.ApplicationCode && x\.OrganizationId == org\)\.ToListAsync/);
  assert.match(iam,/db\.UserPermissionOverrides\.RemoveRange\(oldOverrides\)/);
  assert.match(iam,/x\.OrganizationId == org && x\.Active\)\.ToListAsync/);
  assert.match(iam,/foreach \(var scope in oldScopes\) scope\.Active = false/);
  assert.match(deps,/x\.OrganizationId == member\.OrganizationId/);
  assert.match(deps,/foreach \(var assignment in viewers\) assignment\.Deactivate\(\)/);
  assert.match(processor,/\? new\[\] \{ invitation\.RequestedRole \}/);
});
test('business dependencies are checked before the remote grant and again before local activation', () => {
  const first = processor.indexOf('await reinvitationGuard.ValidateAsync(previous, txCt)');
  const remote = processor.indexOf('await identity.EnsureAsync');
  const second = processor.indexOf('await reinvitationGuard.ValidateAsync(member, txCt)');
  const activate = processor.indexOf('member.AcceptReinvitation(invitation, provisioned.UserId)');
  assert.ok(first > 0 && first < remote && remote < second && second < activate);
  assert.match(deps,/EnrollmentStatus\.Active/);
  assert.match(deps,/WorkplaceTutorAssignmentStatus\.Active/);
});
test('new error key is translated in both languages and used in access and invitation UI', () => {
  for (const language of ['fr','en']) {
    const translations = JSON.parse(read(ui, `public/i18n/${language}.json`));
    assert.ok(translations.access.api.reinvitationReview.length > 20);
  }
  assert.match(read(ui,'src/app/features/access/access.component.ts'),/ACCESS_REINVITATION_REVIEW/);
  assert.match(read(ui,'src/app/features/auth/accept-invitation.component.ts'),/access\.api\.reinvitationReview/);
});
test('invitation concurrency version advances on reservation and recovery', () => {
  assert.match(invitation,/Status = AccessInvitationStatus\.Processing;\s*Version\+\+;/);
  assert.match(invitation,/Status = AccessInvitationStatus\.Accepted;\s*Version\+\+;/);
  assert.match(invitation,/RecordRetryableFailure[\s\S]*?Status = AccessInvitationStatus\.Pending;\s*Version\+\+;/);
});
