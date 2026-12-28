import { apiErrorCode as billingErrorCode } from "../../core/errors/api-error-code";
import { ConfirmationService } from "../../core/confirmation/confirmation.service";
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { ProgramApiStoreService } from "../../core/api-data/program-api-store.service";
import { StudentApiStoreService } from "../../core/api-data/student-api-store.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";
import type { AccessAccount, AccessPermissionKey } from "../../core/access/access.models";
import { PedagoraAccessApiService, type ProductAccount, type OwnershipTransferStatus } from "../../core/access/pedagora-access-api.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { ApplicationNotificationService } from "../../core/notifications/application-notification.service";
import { RealtimeService } from "../../core/realtime/realtime.service";
import type { MembershipRole, WorkspaceMembership } from "../../core/models/workspace.models";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { SessionService } from "../../core/session/session.service";
import { AccessAssignmentDrawerComponent } from "./access-assignment-drawer/access-assignment-drawer.component";
import { assignmentBlockReason, assignmentErrorKey, isBusinessAssignmentRole, isAssignmentConfirmed, isQueuedAssignmentConfirmed, matchesQueuedBusinessAssignment, matchesBusinessAssignment,
  normalizedEmail, resolveAssignmentAccount, type AssignmentDrawerTarget, type ExpectedBusinessAssignment } from "./assignment-policy";

@Component({
  selector: "app-access",
  imports: [FormsModule, TranslatePipe, AccessAssignmentDrawerComponent],
  templateUrl: "./access.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccessComponent {
  private readonly confirmation = inject(ConfirmationService);
  private readonly api = inject(PedagoraAccessApiService);
  private readonly translate = inject(TranslateService);
  private readonly route = inject(ActivatedRoute);
  private readonly studentStore = inject(StudentApiStoreService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly accessPolicy = inject(AccessPolicyService);
  private readonly realtime = inject(RealtimeService);
  private readonly session = inject(SessionService);
  readonly programStore = inject(ProgramApiStoreService);
  readonly workspace = inject(WorkspaceContextService);

  readonly accounts = signal<AccessAccount[]>([]);
  readonly invitationPending = signal(false);
  readonly inviteValidationError = signal<"" | "required" | "email">("");
  readonly search = signal("");
  readonly roleFilter = signal<"all" | MembershipRole>("all");
  readonly selectedId = signal("");
  readonly assignmentDrawerOpen = signal(false);
  private readonly assignmentDrawerTarget = signal<AssignmentDrawerTarget | null>(null);
  private readonly assignmentSnapshot = signal<AccessAccount | null>(null);
  readonly assignmentBusy = signal(false);
  readonly assignmentNeedsRefresh = signal(false);
  readonly assignmentFeedback = signal("");
  private readonly uncertainAssignmentTargets = new Set<string>();
  private readonly accountListContext = signal("");
  readonly assignmentDrawerAccount = computed(() => {
    const target = this.assignmentDrawerTarget();
    return target && target.context === this.ownershipContext() ? this.assignmentSnapshot() : null;
  });
  private loadSequence = 0;
  private readonly ownershipListContext = signal("");
  private readonly ownershipPreview = signal<{ key: string; state: "checking" | "passed" | "review" | "unavailable";
    transferEnabled?: boolean; targetRole?: string } | null>(null);
  readonly ownershipOperation = signal<{ context: string; operationId: string; state: "submitting" | "uncertain" | OwnershipTransferStatus["state"] } | null>(null);
  private ownershipOperationSequence = 0;
  private ownershipPreviewSequence = 0;

  inviteFirstName = "";
  inviteLastName = "";
  inviteEmail = "";
  inviteRole: MembershipRole = "trainer";

  readonly stats = computed(() => {
    const values = this.accounts();
    return {
      total: values.length,
      active: values.filter((item) => item.access === "active").length,
      assignments: values.reduce((sum, item) => sum + (item.assignments?.length ?? 0), 0),
      multiScope: values.filter((item) => (item.assignments?.length ?? 0) > 1).length,
    };
  });

  readonly filteredAccounts = computed(() => {
    const query = this.search().trim().toLocaleLowerCase("fr-FR");
    const role = this.roleFilter();
    return this.accounts().filter((account) => {
      const matchesRole = role === "all" || account.role === role;
      const assignmentText = (account.assignments ?? [])
        .map((assignment) => `${this.organizationName(assignment.organizationId)} ${this.siteName(assignment.siteId)} ${this.programName(assignment.programId)}`)
        .join(" ");
      const haystack = `${account.firstName ?? ""} ${account.lastName ?? ""} ${account.email ?? ""} ${assignmentText}`.toLocaleLowerCase("fr-FR");
      return matchesRole && (!query || haystack.includes(query));
    });
  });

  readonly selectedAccount = computed(() =>
    this.accounts().find((item) => item.id === this.selectedId()) ?? this.accounts()[0] ?? null,
  );

  constructor() {
    // The initial setup wizard and responsibility selectors can deep-link directly to
    // the required product role. Reject arbitrary query-string values.
    this.route.queryParamMap.subscribe(params => {
      const requestedSearch = params.get("search");
      if (requestedSearch !== null) this.search.set(requestedSearch);
      const role = params.get("inviteRole");
      if (role === "site_direction" || role === "pedagogical_manager" || role === "trainer") {
        this.inviteRole = role;
      }
    });
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      const context = this.ownershipContext(); // Bind list and drawer to both tenant and actor.
      untracked(() => {
        if (context !== this.accountListContext()) {
          this.accounts.set([]);
          this.selectedId.set("");
          this.accountListContext.set("");
          this.closeAssignments();
        }
        if (!context) {
          this.loadSequence++;
          this.ownershipListContext.set("");
          this.ownershipPreview.set(null);
          this.ownershipOperationSequence++;
          this.ownershipOperation.set(null);
          return;
        }
        void this.reload();
      });
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event) return;
      if (event.typeKey === "pedagora.access.invitation.capacity-queue-changed.v1" || event.typeKey === "pedagora.access.invitation.created.v1"
        || event.typeKey === "pedagora.access.invitation.accepted.v1"
        || event.typeKey.startsWith("pedagora.access.member.")
        || event.typeKey.startsWith("pedagora.training.enrollment.")
        || event.typeKey === "pedagora.training.cohort-viewer-assignment.changed.v1"
        || event.typeKey === "pedagora.organization.ownership-transferred.v1") {
        untracked(() => void this.reload(false));
      }
    });
  }

  initials(account: AccessAccount): string {
    return `${account.firstName?.[0] ?? ""}${account.lastName?.[0] ?? ""}`.toUpperCase();
  }
  roleKey(role: MembershipRole): string { return `access.roles.${role}`; }
  stateKey(account: AccessAccount): string { return account.waitingForCapacity ? "capacityQueue.waiting" : `access.states.${account.access}`; }

  roleBadgeClasses(role: MembershipRole): string {
    if (role === "read_only") return "bg-[#f1f4f8] text-[#64748b]";
    if (role === "jury") return "bg-[#f4ebff] text-[#7c3aed]";
    return "bg-[#e5f2ff] text-[#2a64a2]";
  }

  stateBadgeClasses(account: AccessAccount): string {
    return account.access === "active"
      ? "bg-[#d8f8df] text-[#18a547]"
      : account.access === "invited"
        ? "bg-[#fff0c9] text-[#8b5e00]"
        : "bg-[#ffe1df] text-[#f22b2b]";
  }

  toggleAccessLabelKey(account: AccessAccount): string {
    if (account.isInvitation || account.access === "invited") return "access.assignments.awaitingAcceptance";
    return account.accessLifecycleState === "Suspending" ? "access.accounts.suspend" :
      account.access === "active" ? "access.accounts.suspend" : "access.accounts.activate";
  }

  responsibleSites(account: AccessAccount) {
    if (!account.id || account.isInvitation || account.access === "invited") return [];
    const id = account.id.toLowerCase();
    return this.workspace.administrativeSites().filter(site =>
      site.managerAuthGateUserId?.toLowerCase() === id);
  }

  responsiblePrograms(account: AccessAccount) {
    return this.programStore.programs().filter(program => program.responsibleTrainerAuthGateUserId === account.id);
  }

  responsibleProgramsTitle(account: AccessAccount): string { return this.responsiblePrograms(account).map(x => x.name).join(" · "); }

  toggleAccessButtonClasses(account: AccessAccount): string {
    return account.access === "active"
      ? "border-[#d9e0e9] bg-white text-[#172033] hover:bg-[#f8fafc]"
      : "border-[#cfe0f1] bg-[#eef6ff] text-[#2a64a2] hover:bg-[#e5f2ff]";
  }

  organizationName(id?: string): string {
    if (!id) return "";
    return this.workspace.organizations().find((item) => item.id === id || item.apiId === id)?.shortName ?? "";
  }
  siteName(id?: string): string {
    if (!id) return "";
    return this.workspace.sites().find((item) => item.id === id || item.apiId === id)?.city ?? "";
  }
  programName(id?: string): string {
    if (!id) return "";
    for (const site of this.workspace.sites()) {
      const program = this.workspace.sitePrograms(site.id).find((item) => item.id === id || item.apiId === id);
      if (program) return program.name ?? "";
    }
    return "";
  }

  readonly activeAssignment = (assignment: WorkspaceMembership): boolean => assignment.active === true;
  assignmentSummary(account: AccessAccount): string {
    if (!(account.assignments?.length ?? 0)) return "";
    const first = account.assignments[0];
    return [this.organizationName(first.organizationId), this.siteName(first.siteId), this.programName(first.programId)]
      .filter((part) => !!part).join(" · ");
  }

  select(account: AccessAccount): void {
    if (account.id !== this.selectedId()) {
      this.ownershipPreviewSequence++;
      this.ownershipPreview.set(null);
    }
    this.selectedId.set(account.id);
  }

  private ownershipContext(): string {
    const user = this.session.session();
    const org = this.workspace.organization()?.apiId?.toLowerCase();
    const actor = user?.userId?.toLowerCase();
    return org && actor && user?.organizationId?.toLowerCase() === org ? `${org}:${actor}` : "";
  }

  canPreviewOwnership(account: AccessAccount): boolean {
    const context = this.ownershipContext();
    const actor = this.session.session()?.userId?.toLowerCase();
    return !!context && context === this.ownershipListContext() && !!actor && !!account.id &&
      this.accessPolicy.can("access.manage") && this.accessPolicy.can("access.privileged.manage") &&
      this.accessPolicy.can("organization.ownership.transfer") &&
      this.accounts().some(row => row.id.toLowerCase() === actor && row.isOrganizationOwner === true &&
        row.access === "active" && !row.isInvitation && !row.pendingRoleChange && !row.accessLifecycleState) &&
      account.id.toLowerCase() !== actor && !account.isInvitation && !account.isOrganizationOwner &&
      account.access === "active" && !account.pendingRoleChange && !account.accessLifecycleState &&
      ["organization_direction", "trainer", "pedagogical_manager", "student", "jury", "secretariat", "read_only"].includes(account.role);
  }

  private ownershipKey(account: AccessAccount): string {
    return `${this.ownershipContext()}:${account.id.toLowerCase()}:${this.loadSequence}`;
  }

  ownershipPreviewState(account: AccessAccount): "checking" | "passed" | "review" | "unavailable" | null {
    const preview = this.ownershipPreview();
    return preview && this.canPreviewOwnership(account) && preview.key === this.ownershipKey(account) ? preview.state : null;
  }

  // Read-only preparation. A bound preview does not authorize the POST; the server repeats its checks.
  async previewOwnershipTransfer(account: AccessAccount): Promise<void> {
    if (!this.canPreviewOwnership(account) || this.ownershipPreviewState(account) === "checking") return;
    const key = this.ownershipKey(account);
    const sequence = ++this.ownershipPreviewSequence;
    const [organizationId, actorId] = this.ownershipContext().split(":");
    const stillCurrent = () => sequence === this.ownershipPreviewSequence && key === this.ownershipKey(account) &&
      this.selectedAccount()?.id === account.id && this.canPreviewOwnership(account);
    this.ownershipPreview.set({ key, state: "checking" });
    try {
      const result = await firstValueFrom(this.api.ownershipTransferPreflight(account.id));
      if (!stillCurrent()) return;
      const bound = result?.preflightPassed === true && typeof result.transferEnabled === "boolean" &&
        typeof result.expectedTargetRole === "string" && !!result.expectedTargetRole &&
        result.organizationId?.toLowerCase() === organizationId && result.previousOwnerUserId?.toLowerCase() === actorId &&
        result.newOwnerUserId?.toLowerCase() === account.id.toLowerCase() &&
        result.previousOwnerNextRole === "PedagoraPilot.OrganizationDirection" &&
        result.newOwnerNextRole === "PedagoraPilot.OrganizationAdministrator";
      this.ownershipPreview.set({ key, state: bound ? "passed" : "review",
        transferEnabled: bound && result.transferEnabled === true, targetRole: bound ? result.expectedTargetRole : undefined });
    } catch (error: unknown) {
      if (!stillCurrent()) return;
      const status = (error as { status?: number })?.status;
      this.ownershipPreview.set({ key, state: status === 403 || status === 404 || status === 409 ? "review" : "unavailable" });
    }
  }
  ownershipTransferEnabled(account: AccessAccount): boolean {
    const preview = this.ownershipPreview();
    return this.ownershipPreviewState(account) === "passed" && preview?.transferEnabled === true && !!preview.targetRole;
  }

  visibleOwnershipOperation() {
    const operation = this.ownershipOperation();
    return operation?.context === this.ownershipContext() ? operation : null;
  }

  canSubmitOwnership(account: AccessAccount): boolean {
    const operation = this.visibleOwnershipOperation();
    return this.ownershipTransferEnabled(account) && (!operation || operation.state === "Completed" || operation.state === "Cancelled");
  }

  private isBoundOwnershipStatus(result: OwnershipTransferStatus | null, context: string, operationId?: string): result is OwnershipTransferStatus {
    const [org, actor] = context.split(":");
    return !!result && !!result.operationId && (!operationId || result.operationId.toLowerCase() === operationId.toLowerCase()) &&
      result.organizationId?.toLowerCase() === org &&
      (result.previousOwnerUserId?.toLowerCase() === actor || result.newOwnerUserId?.toLowerCase() === actor) &&
      ["Reserved", "IamCommitted", "Completed", "Cancelled"].includes(result.state);
  }

  async confirmOwnershipTransfer(account: AccessAccount): Promise<void> {
    if (!this.canSubmitOwnership(account) || this.selectedAccount()?.id !== account.id) return;
    const preview = this.ownershipPreview();
    if (!preview?.targetRole) return;
    if (typeof globalThis.crypto?.randomUUID !== "function") {
      this.notifications.error("access.ownership.unavailable", "/acces");
      return;
    }
    const context = this.ownershipContext();
    const key = this.ownershipKey(account);
    if (!await this.confirmation.ask({ message: this.translate.instant("access.ownership.confirm", { name: `${account.firstName} ${account.lastName}`.trim() }), tone: "warning" })) return;
    if (context !== this.ownershipContext() || key !== this.ownershipKey(account) || !this.canSubmitOwnership(account)) return;
    const sequence = ++this.ownershipOperationSequence;
    const operationId = globalThis.crypto.randomUUID();
    this.ownershipOperation.set({ context, operationId, state: "submitting" });
    try {
      const result = await firstValueFrom(this.api.transferOwnership(account.id, operationId, preview.targetRole));
      if (sequence !== this.ownershipOperationSequence || context !== this.ownershipContext()) return;
      if (this.isBoundOwnershipStatus(result, context, operationId) &&
          result.newOwnerUserId.toLowerCase() === account.id.toLowerCase()) {
        this.ownershipOperation.set({ context, operationId, state: result.state });
      } else {
        this.ownershipOperation.set({ context, operationId, state: "uncertain" });
      }
    } catch {
      if (sequence === this.ownershipOperationSequence && context === this.ownershipContext())
        this.ownershipOperation.set({ context, operationId, state: "uncertain" });
    }
    // No auto retry, no new operation ID and no success notification on an ambiguous response.
    if (sequence === this.ownershipOperationSequence && context === this.ownershipContext()) void this.refreshOwnershipOperation();
  }

  async refreshOwnershipOperation(): Promise<void> {
    const context = this.ownershipContext();
    if (!context || this.visibleOwnershipOperation()?.state === "submitting") return;
    const sequence = ++this.ownershipOperationSequence;
    try {
      const result = await firstValueFrom(this.api.latestOwnershipTransfer());
      if (sequence !== this.ownershipOperationSequence || context !== this.ownershipContext()) return;
      const current = this.visibleOwnershipOperation();
      // A 204 or an older operation cannot resolve a locally uncertain POST.
      if (!this.isBoundOwnershipStatus(result, context, current && current.state !== "Completed" && current.state !== "Cancelled" ? current.operationId : undefined)) return;
      this.ownershipOperation.set({ context, operationId: result.operationId, state: result.state });
    } catch { /* A reserved or revoked participant may be temporarily denied; do not infer a failure. */ }
  }

  setSearch(value: string): void { this.search.set(value ?? ""); }
  setRoleFilter(value: string): void { this.roleFilter.set((value || "all") as "all" | MembershipRole); }

  readonly roleOptions: readonly MembershipRole[] = [
    "organization_admin",
    "organization_direction",
    "site_direction",
    "pedagogical_manager",
    "secretariat",
    "trainer",
    "student",
    "jury",
    "read_only",
  ];

  readonly filterRoleOptions = [...this.roleOptions, "internship_tutor" as const];

  canAssignRole(role: MembershipRole): boolean {
    if (role === "internship_tutor") return false;
    return role !== "organization_admin" || this.accessPolicy.can("access.privileged.manage");
  }

  canManageAccount(account: AccessAccount): boolean {
    return account.accessLifecycleState !== "OwnershipTransferPending" &&
      (account.role !== "organization_admin" || this.accessPolicy.can("access.privileged.manage"));
  }

  async changeRole(account: AccessAccount, role: string): Promise<void> {
    if (account.isInvitation) { this.notifications.error("access.api.pendingActionError", "/acces"); return; }
    if (!this.canManageAccount(account) || account.role === "internship_tutor") return;
    const nextRole = role as MembershipRole;
    if (!this.roleOptions.includes(nextRole) || !this.canAssignRole(nextRole) || nextRole === account.role) return;
    try {
      await firstValueFrom(this.api.setRole(account.id, nextRole));
      await this.reload(false);
    } catch (error: unknown) { this.notifyIdentityWriteError(error, "access.api.roleError"); }
  }

  async toggleAccess(account: AccessAccount): Promise<void> {
    if (!this.canManageAccount(account)) return;
    if (account.isInvitation) { this.notifications.error("access.api.pendingActionError", "/acces"); return; }
    try {
      if (account.accessLifecycleState === "Revoking") { this.notifications.error("access.api.lifecyclePending", "/acces"); return; }
      await firstValueFrom(this.api.setActive(account.id, account.accessLifecycleState !== "Suspending" && account.access !== "active"));
      await this.reload(false);
    } catch (error: unknown) { this.notifyIdentityWriteError(error, "access.api.updateError"); }
  }

  async deleteAccount(account: AccessAccount): Promise<void> {
    if (!this.canManageAccount(account)) return;
    const context = this.ownershipContext();
    try {
      if (account.isInvitation) {
        if (!await this.confirmation.ask({ message: this.translate.instant("confirmation.revokeInvitation"), confirmKey: "confirmation.remove", tone: "danger" })) return;
        if (context !== this.ownershipContext() || !this.canManageAccount(account)) return;
        await firstValueFrom(this.api.revokeInvitation(account.id));
      } else {
        const impact = await firstValueFrom(this.api.removalImpact(account.id));
        if (impact.hasBlockingDependencies) {
          const detail = [
            ['access.api.impactOwner', impact.ownedOrganizations],
            ['access.api.impactPrograms', impact.responsiblePrograms],
            ['access.api.impactCohorts', impact.managedCohorts],
            ['access.api.impactTrainer', impact.activeTrainerAssignments],
            ['access.api.impactSessions', impact.upcomingTrainingSessions],
            ['access.api.impactJury', impact.openJuryAssignments],
            ['access.api.impactEnrollment', impact.openLearnerEnrollments],
            ['access.api.impactTutor', impact.activeTutorAssignments],
            ['access.api.impactSites', impact.managedSites],
          ] as const;
          const summary = detail.filter(([, count]) => count > 0)
            .map(([key, count]) => `${this.translate.instant(key)}: ${count}`).join('\n');
          if (context !== this.ownershipContext() || !this.canManageAccount(account)) return;
          await this.confirmation.ask({
            titleKey: "access.api.removalBlockedTitle", tone: "warning", acknowledgeOnly: true,
            subject: `${account.firstName} ${account.lastName}`.trim() || account.email,
            message: `${this.translate.instant('access.api.activeBusinessDependencies')}\n\n${summary}`,
          });
          return;
        }
        if (context !== this.ownershipContext()) return;
        if (!await this.confirmation.ask({ message: this.translate.instant("confirmation.revokeMember"), confirmKey: "confirmation.remove", tone: "danger" })) return;
        if (context !== this.ownershipContext() || !this.canManageAccount(account)) return;
        await firstValueFrom(this.api.revoke(account.id));
      }
      if (context !== this.ownershipContext()) return;
      const refreshed = await this.reload(false);
      if (context !== this.ownershipContext()) return;
      if (!refreshed) this.notifications.error("access.api.removalRefreshUnconfirmed", "/acces");
      else if (this.accounts().some(row => row.id === account.id))
        this.notifications.error("access.api.removalStillVisible", "/acces");
    } catch (error: unknown) {
      if (context === this.ownershipContext()) this.notifyIdentityWriteError(error, "access.api.deleteError");
    }
  }

  async togglePermission(permission: AccessPermissionKey): Promise<void> {
    const selected = this.selectedAccount();
    if (!selected || !this.canManageAccount(selected) || selected.role === "read_only" || selected.role === "internship_tutor") return;
    if (selected.isInvitation || selected.access === "invited") { this.notifications.error("access.api.pendingActionError", "/acces"); return; }
    const current = selected.permissions.find((entry) => entry.key === permission)?.enabled ?? false;
    try {
      await firstValueFrom(this.api.setPermission(selected.id, permission, !current));
      await this.reload(false);
    } catch (error: unknown) { this.notifyIdentityWriteError(error, "access.api.permissionError"); }
  }

  openAssignments(account: AccessAccount): void {
    const context = this.ownershipContext();
    if (!context || this.accountListContext() !== context || !this.accessPolicy.can("access.manage") ||
        !this.canManageAccount(account) || this.assignmentBusy() || !this.accounts().some(row => row.id === account.id)) return;
    this.selectedId.set(account.id);
    const target: AssignmentDrawerTarget = { context, id: account.id, email: normalizedEmail(account.email),
      wasInvitation: account.isInvitation === true || account.access === "invited" };
    if (!target.email) return;
    this.assignmentDrawerTarget.set(target);
    this.assignmentSnapshot.set(account);
    this.assignmentFeedback.set("");
    this.assignmentNeedsRefresh.set(this.uncertainAssignmentTargets.has(this.assignmentRefreshKey(target)));
    this.assignmentDrawerOpen.set(true);
  }

  closeAssignments(): void {
    this.assignmentDrawerOpen.set(false);
    this.assignmentDrawerTarget.set(null);
    this.assignmentSnapshot.set(null);
    this.assignmentFeedback.set("");
    this.assignmentNeedsRefresh.set(false);
  }

  canWriteDrawerAccount(account: AccessAccount): boolean {
    const target = this.assignmentDrawerTarget();
    return !!target && this.isCurrentDrawer(target) && this.accountListContext() === target.context &&
      this.assignmentSnapshot()?.id === account.id && this.accessPolicy.can("access.manage") && this.canManageAccount(account);
  }

  private isCurrentDrawer(target: AssignmentDrawerTarget): boolean {
    return this.assignmentDrawerOpen() && this.assignmentDrawerTarget() === target && target.context === this.ownershipContext();
  }

  private assignmentRefreshKey(target: AssignmentDrawerTarget): string { return `${target.context}:${target.email}`; }

  private markAssignmentRefresh(target: AssignmentDrawerTarget, required: boolean): void {
    const key = this.assignmentRefreshKey(target);
    if (required) this.uncertainAssignmentTargets.add(key);
    else this.uncertainAssignmentTargets.delete(key);
    if (this.isCurrentDrawer(target)) this.assignmentNeedsRefresh.set(required);
  }

  private async readAssignmentAccount(target: AssignmentDrawerTarget): Promise<AccessAccount | null> {
    if (!this.isCurrentDrawer(target)) return null;
    // Read the exact identity, even when acceptance changes the ID or the first page no longer contains it.
    const page = await firstValueFrom(this.api.list(1, target.email, 100));
    if (!this.isCurrentDrawer(target)) return null;
    const matching = (page?.items ?? []).map(item => this.mapAccount(item)).filter(row => normalizedEmail(row.email) === target.email);
    const account = resolveAssignmentAccount(target, matching);
    ++this.loadSequence; // Prevent a list request started before the mutation from overwriting this verified result.
    this.accounts.set([...this.accounts().filter(row => normalizedEmail(row.email) !== target.email), ...matching]);
    if (account) {
      this.assignmentSnapshot.set(account);
      this.selectedId.set(account.id);
    }
    if (this.ownershipListContext() !== target.context) void this.reload(false);
    return account;
  }

  async refreshAssignments(): Promise<void> {
    const target = this.assignmentDrawerTarget();
    if (!target || !this.isCurrentDrawer(target) || this.assignmentBusy()) return;
    this.assignmentBusy.set(true);
    try {
      const account = await this.readAssignmentAccount(target);
      if (!this.isCurrentDrawer(target)) return;
      this.markAssignmentRefresh(target, !account);
      this.assignmentFeedback.set(!account ? "access.assignments.accountUnavailable" :
        account.isInvitation || account.access === "invited" ? "access.assignments.stillPending" : "access.assignments.refreshed");
    } catch {
      if (this.isCurrentDrawer(target)) {
        this.markAssignmentRefresh(target, true);
        this.assignmentFeedback.set("access.assignments.refreshFailed");
      }
    } finally { this.assignmentBusy.set(false); }
  }

  async addAssignment(assignment: WorkspaceMembership): Promise<void> {
    const target = this.assignmentDrawerTarget();
    const selected = this.assignmentDrawerAccount();
    if (!target || !selected || !this.canWriteDrawerAccount(selected) || this.assignmentBusy() || this.assignmentNeedsRefresh()) return;
    const blocked = assignmentBlockReason(selected);
    if (blocked) { this.assignmentFeedback.set(blocked); return; }
    if (assignment.userId !== selected.id || assignment.role !== selected.role || assignment.scope !== "cohort" || !isBusinessAssignmentRole(assignment.role)) {
      this.assignmentFeedback.set("access.assignments.invalidSelection"); return;
    }
    const org = this.workspace.organization();
    const site = this.workspace.sites().find(x => x.id === assignment.siteId || x.apiId === assignment.siteId);
    const program = site && this.workspace.sitePrograms(site.id).find(x => x.id === assignment.programId || x.apiId === assignment.programId);
    const cohort = site && this.workspace.siteCohorts(site.id).find(x => (x.id === assignment.cohortId || x.apiId === assignment.cohortId) &&
      (x.programId === program?.id || x.programId === program?.apiId));
    if (!org?.apiId || (org.id !== assignment.organizationId && org.apiId !== assignment.organizationId) ||
        !site?.apiId || !program?.apiId || !cohort?.apiId || cohort.status === "completed" || cohort.status === "cancelled") {
      this.assignmentFeedback.set("access.assignments.invalidSelection"); return;
    }
    const expected: ExpectedBusinessAssignment = { userId: selected.id, organizationId: org.apiId, siteId: site.apiId,
      programId: program.apiId, cohortId: cohort.apiId, role: assignment.role };
    if (selected.assignments.some(row => matchesBusinessAssignment(row, expected) || matchesQueuedBusinessAssignment(row, expected))) {
      this.assignmentFeedback.set("access.assignments.alreadyAssigned"); return;
    }
    this.assignmentBusy.set(true);
    this.markAssignmentRefresh(target, true);
    this.assignmentFeedback.set("");
    try {
      const receipt = await firstValueFrom(this.api.addAssignment(selected.id, { role: assignment.role, cohortId: cohort.apiId }));
      if (!this.isCurrentDrawer(target)) return;
      const persisted = await this.readAssignmentAccount(target);
      if (!this.isCurrentDrawer(target)) return;
      const validMember = !!persisted && persisted.id === selected.id && !assignmentBlockReason(persisted);
      const queued = !!persisted && validMember && isQueuedAssignmentConfirmed(receipt, persisted.assignments, expected);
      // A concurrent capacity increase may already have converted this queue receipt to an enrollment.
      const activated = !!persisted && validMember && matchesQueuedBusinessAssignment(receipt, expected) &&
        persisted.assignments.some(row => matchesBusinessAssignment(row, expected));
      const confirmed = !!persisted && validMember && (queued || activated || isAssignmentConfirmed(receipt, persisted.assignments, expected));
      this.markAssignmentRefresh(target, !confirmed);
      this.assignmentFeedback.set(queued ? "capacityQueue.assignmentWaiting" : confirmed ? "access.assignments.saved" : "access.assignments.unconfirmed");
      if (confirmed && assignment.role === "student") void this.studentStore.reload();
    } catch (error: unknown) {
      if (this.isCurrentDrawer(target)) this.assignmentFeedback.set(assignmentErrorKey(error));
    } finally { this.assignmentBusy.set(false); }
  }

  async removeAssignment(assignmentId: string): Promise<void> {
    const target = this.assignmentDrawerTarget();
    const selected = this.assignmentDrawerAccount();
    if (!target || !selected || !this.canWriteDrawerAccount(selected) || assignmentBlockReason(selected) ||
        this.assignmentBusy() || this.assignmentNeedsRefresh() || !selected.assignments.some(row => row.id === assignmentId)) return;
    this.assignmentBusy.set(true);
    this.markAssignmentRefresh(target, true);
    this.assignmentFeedback.set("");
    try {
      await firstValueFrom(this.api.removeAssignment(selected.id, assignmentId));
      if (!this.isCurrentDrawer(target)) return;
      const persisted = await this.readAssignmentAccount(target);
      if (!this.isCurrentDrawer(target)) return;
      const confirmed = !!persisted && persisted.id === selected.id && !assignmentBlockReason(persisted) &&
        !persisted.assignments.some(row => row.id === assignmentId);
      this.markAssignmentRefresh(target, !confirmed);
      this.assignmentFeedback.set(confirmed ? "access.assignments.removed" : "access.assignments.unconfirmed");
      if (confirmed && selected.role === "student") void this.studentStore.reload();
    } catch (error: unknown) {
      if (this.isCurrentDrawer(target)) this.assignmentFeedback.set(assignmentErrorKey(error));
    } finally { this.assignmentBusy.set(false); }
  }

  async recoverQaInvitation(): Promise<void> {
    const target = this.assignmentDrawerTarget();
    const selected = this.assignmentDrawerAccount();
    if (!target || !selected || !this.canWriteDrawerAccount(selected) || !selected.isInvitation || !selected.qaRecoveryAvailable ||
        this.assignmentBusy() || this.assignmentNeedsRefresh() || !selected.invitationCohortId) return;
    if (!await this.confirmation.ask({ message: this.translate.instant("access.assignments.qaRecoveryConfirm"), tone: "warning" })) return;
    if (!this.isCurrentDrawer(target) || this.assignmentBusy() || this.assignmentNeedsRefresh() || !this.canWriteDrawerAccount(selected)) return;
    this.assignmentBusy.set(true);
    this.markAssignmentRefresh(target, true);
    this.assignmentFeedback.set("");
    try {
      const receipt = await firstValueFrom(this.api.recoverQaInvitation(selected.id));
      if (!this.isCurrentDrawer(target)) return;
      const persisted = await this.readAssignmentAccount(target);
      if (!this.isCurrentDrawer(target)) return;
      const confirmed = receipt?.status === "Accepted" && receipt.invitationId === selected.id && !!receipt.userId &&
        !!persisted && persisted.id === receipt.userId && !assignmentBlockReason(persisted) && persisted.role === "student" &&
        persisted.assignments.some(row => row.active && row.role === "student" && row.scope === "cohort" &&
          row.userId === receipt.userId && row.organizationId === this.workspace.organization()?.apiId &&
          row.cohortId === selected.invitationCohortId);
      this.markAssignmentRefresh(target, !confirmed);
      this.assignmentFeedback.set(confirmed ? "access.assignments.recoveryAccepted" : "access.assignments.unconfirmed");
      if (confirmed) void this.studentStore.reload();
    } catch (error: unknown) {
      if (this.isCurrentDrawer(target)) this.assignmentFeedback.set(assignmentErrorKey(error));
    } finally { this.assignmentBusy.set(false); }
  }

  async invite(): Promise<void> {
    const firstName = this.inviteFirstName.trim();
    const lastName = this.inviteLastName.trim();
    const email = this.inviteEmail.trim();
    if (this.invitationPending()) return;
    if (!firstName || !lastName || !email) { this.inviteValidationError.set("required"); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { this.inviteValidationError.set("email"); return; }
    this.inviteValidationError.set("");
    if (this.inviteRole === "student") {
      // Use exactly the same invitation/receipt flow as the Stagiaires screen.
      // The access form has no cohort selector: never pick an arbitrary promotion.
      const cohort = this.workspace.cohort();
      if (!cohort?.apiId || !this.workspace.cohorts().some((item) => item.id === cohort.id && item.apiId === cohort.apiId)) {
        this.notifications.error("students.api.invalidContext", "/acces");
        return;
      }
      const receipt = await this.studentStore.create({
        firstName, lastName, email,
        phone: "", birthDate: "", promotionId: cohort.id, startDate: "",
      });
      if (!receipt) return; // Never display a false success or clear a failed form.
      this.inviteFirstName = ""; this.inviteLastName = ""; this.inviteEmail = ""; this.inviteRole = "trainer";
      await this.reload(false);
      this.selectedId.set(this.accounts().find((account) => account.email.toLowerCase() === receipt.email.toLowerCase())?.id ?? "");
      return;
    }
    const notificationScope = this.notifications.scope();
    this.invitationPending.set(true);
    try {
      const created = await firstValueFrom(this.api.invite({ firstName, lastName, email, role: this.inviteRole }));
      if (created?.id) this.notifications.record("invitation", created.status === "WaitingForCapacity" ? "capacityQueue.requestRegistered" : "attention.invitationRegistered", "/acces", notificationScope);
      this.inviteFirstName = ""; this.inviteLastName = ""; this.inviteEmail = ""; this.inviteRole = "trainer";
      await this.reload(false);
      const account = this.accounts().find((x) => x.id === created?.id)
        ?? this.accounts().find((x) => x.email.toLowerCase() === email.toLowerCase());
      this.selectedId.set(account?.id ?? "");
      // Invited identities cannot receive scoped memberships until acceptance.
      // Offer the assignment drawer only when the account is already an active member.
      if (account && !account.isInvitation && account.access === "active" && this.canManageAccount(account)) {
        this.openAssignments(account);
      }
    } catch (error: unknown) {
      if (billingErrorCode(error).startsWith("BILLING_")) return;
      const response = error as { error?: { code?: string; error?: string } };
      const code = response.error?.code ?? response.error?.error;
      const key = code === "ACCESS_CANNOT_INVITE_SELF" ? "access.api.selfInviteError"
        : code === "ACCESS_MEMBER_ALREADY_EXISTS" ? "access.api.memberExistsError"
        : code === "ACCESS_INVITATION_ALREADY_EXISTS" ? "access.api.invitationExistsError"
        : code === "ACCESS_REINVITATION_REVIEW" || code === "ACCESS_LIFECYCLE_REVIEW" ? "access.api.reinvitationReview"
        : code === "ACCESS_LIFECYCLE_DEPENDENCIES" ? "access.api.lifecycleDependencies"
        : "access.api.inviteError";
      this.notifications.error(key, "/acces");
    }
    finally { this.invitationPending.set(false); }
  }

  private notifyIdentityWriteError(error: unknown, fallback: string): void {
    const response = error as { error?: { code?: string; error?: string } };
    const code = response?.error?.code ?? response?.error?.error;
    const key = code === "AUTHGATE_ACCESS_WRITE_STANDARD_REQUIRED" ? "access.api.standardIdentityWriteRequired"
      : code === "ACCESS_ROLE_TRANSITION_REVIEW" ? "access.api.roleTransitionReview"
      : code === "ACCESS_ROLE_TRANSITION_PENDING" ? "access.api.roleTransitionPending"
      : code === "ACCESS_ROLE_TRANSITION_CONFLICT" ? "access.api.roleTransitionConflict"
      : code === "ACCESS_REINVITATION_REVIEW" ? "access.api.reinvitationReview"
      : code === "ACCESS_LIFECYCLE_REVIEW" ? "access.api.lifecycleReview"
      : code === "ACCESS_LIFECYCLE_PENDING" ? "access.api.lifecyclePending"
       : code === "ACCESS_LIFECYCLE_DEPENDENCIES" ? "access.api.lifecycleDependencies"
      : code === "ACCESS_PERMISSION_REVIEW" ? "access.api.permissionReview"
      : code === "ACCESS_PERMISSION_CHANGED" ? "access.api.permissionChanged"
      : code === "AUTHGATE_UPSTREAM_UNAVAILABLE" ? "access.api.permissionServiceUnavailable" : fallback;
    this.notifications.error(key, "/acces");
    if (code === "ACCESS_ROLE_TRANSITION_PENDING" || code === "ACCESS_LIFECYCLE_PENDING" || code === "ACCESS_PERMISSION_CHANGED") void this.reload(false);
  }

  private async reload(notify = true): Promise<boolean> {
    const sequence = ++this.loadSequence;
    const ownershipContext = this.ownershipContext();
    this.ownershipListContext.set("");
    this.ownershipPreviewSequence++;
    this.ownershipPreview.set(null);
    try {
      const page = await firstValueFrom(this.api.list(1, "", 100));
      if (sequence !== this.loadSequence || !ownershipContext || ownershipContext !== this.ownershipContext()) return false;
      const accounts = (page?.items ?? []).map((item) => this.mapAccount(item));
      this.accounts.set(accounts);
      this.accountListContext.set(ownershipContext);
      const target = this.assignmentDrawerTarget();
      if (target && this.isCurrentDrawer(target)) {
        const account = resolveAssignmentAccount(target, accounts);
        if (account) this.assignmentSnapshot.set(account);
        else this.markAssignmentRefresh(target, true);
      }
      if (ownershipContext === this.ownershipContext()) {
        this.ownershipListContext.set(ownershipContext);
        void this.refreshOwnershipOperation();
      }
      if (!accounts.some((x) => x.id === this.selectedId())) this.selectedId.set(accounts[0]?.id ?? "");
      return true;
    } catch {
      if (sequence !== this.loadSequence || ownershipContext !== this.ownershipContext()) return false;
      this.accounts.set([]); this.selectedId.set(""); this.accountListContext.set("");
      const target = this.assignmentDrawerTarget();
      if (target && this.isCurrentDrawer(target)) this.markAssignmentRefresh(target, true);
      if (notify) this.notifications.error("access.api.loadError", "/acces");
      return false;
    }
  }

  private mapAccount(item: ProductAccount): AccessAccount {
    return {
      id: item?.id ?? "", email: item?.email ?? "", firstName: item?.firstName ?? "", lastName: item?.lastName ?? "",
      // Do not derive the select value from the complete Identity roles collection.
      // The backend exposes the canonical role attached to this application membership.
      role: this.mapMembershipRole(item?.primaryRole ? [item.primaryRole] : (item?.roles ?? [])),
      access: item?.status === "Invited" ? "invited" : item?.status === "Active" ? "active" : "suspended",
      permissions: (item?.permissions ?? []).map((x) => ({ key: x.key, enabled: !!x.enabled })),
      assignments: (item?.assignments ?? []).map((x) => ({
        id: x?.id ?? "", userId: x?.userId ?? item?.id ?? "", role: x?.role ?? "read_only", scope: x?.scope ?? "organization",
        organizationId: x?.organizationId ?? "", siteId: x?.siteId ?? "", programId: x?.programId ?? "",
        cohortId: x?.cohortId ?? "", examSessionId: x?.examSessionId ?? "", active: x?.active ?? false, warningKey: x?.warningKey ?? null,
      })),
      isInvitation: !!item?.isInvitation, accessLifecycleState: item?.accessLifecycleState === "Active" ? null : item?.accessLifecycleState,
      waitingForCapacity: item?.waitingForCapacity === true, invitationCohortId: item?.invitationCohortId, invitationExpiresAtUtc: item?.invitationExpiresAtUtc,
      invitationNeedsReview: item?.invitationNeedsReview === true, qaRecoveryAvailable: item?.qaRecoveryAvailable === true,
      isOrganizationOwner: item?.isOrganizationOwner === true, pendingRoleChange: item?.pendingRoleChange,
    };
  }

  private mapMembershipRole(roles: string[]): MembershipRole {
    const values = roles.map((value) => (value ?? "").toLowerCase());
    if (values.some((value) => value.includes("organizationadministrator"))) return "organization_admin";
    if (values.some((value) => value.includes("organizationdirection"))) return "organization_direction";
    if (values.some((value) => value.includes("sitedirection"))) return "site_direction";
    if (values.some((value) => value.includes("pedagogicalmanager"))) return "pedagogical_manager";
    if (values.some((value) => value.includes("secretariat"))) return "secretariat";
    if (values.some((value) => value.includes("trainer"))) return "trainer";
    if (values.some((value) => value.includes("student"))) return "student";
    if (values.some((value) => value.includes("jury"))) return "jury";
    if (values.some(value => value === "pedagorapilot.internshiptutor" || value === "internship_tutor")) return "internship_tutor";
    return "read_only";
  }
}
