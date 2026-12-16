import { ConfirmationService } from "../../../core/confirmation/confirmation.service";
import { ChangeDetectionStrategy, Component, OnInit, effect, inject, input, output, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { TranslateService } from "../../../core/i18n/translate.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import type { AccessAccount } from "../../../core/access/access.models";
import type { MembershipRole, MembershipScope, WorkspaceMembership } from "../../../core/models/workspace.models";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { assignmentBlockReason, isBusinessAssignmentRole } from "../assignment-policy";

@Component({ selector: "app-access-assignment-drawer", imports: [FormsModule, TranslatePipe], templateUrl: "./access-assignment-drawer.component.html", changeDetection: ChangeDetectionStrategy.OnPush })
export class AccessAssignmentDrawerComponent implements OnInit {
  private readonly confirmation = inject(ConfirmationService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly translate = inject(TranslateService);
  readonly account = input.required<AccessAccount>();
  readonly closed = output<void>();
  readonly assignmentAdded = output<WorkspaceMembership>();
  readonly assignmentRemoved = output<string>();
  readonly refreshRequested = output<void>();
  readonly qaRecoveryRequested = output<void>();
  readonly busy = input(false);
  readonly needsRefresh = input(false);
  readonly feedback = input("");
  readonly writeAllowed = input(false);

  get organizations() {
    const current = this.workspace.organization();
    return current ? [current] : [];
  }
  scope: MembershipScope = "cohort";
  organizationId = this.workspace.organization()?.id ?? "";
  siteId = this.workspace.site()?.id ?? "";
  programId = this.workspace.program()?.id ?? "";
  cohortId = this.workspace.cohort()?.id ?? "";
  examSessionId = "";
  readonly showCreate = signal(false);

  constructor() {
    effect(() => {
      // Do not clear the form until the parent confirms persistence by reading the API.
      if (this.feedback() === "access.assignments.saved" || this.feedback() === "capacityQueue.assignmentWaiting" || this.blockReason()) this.showCreate.set(false);
    });
  }

  ngOnInit(): void { this.initializeSelection(); }

  scopeOptions(): readonly MembershipScope[] {
    return isBusinessAssignmentRole(this.account().role) ? ["cohort"] : [];
  }

  blockReason(): string { return assignmentBlockReason(this.account()); }
  canEdit(): boolean { return this.writeAllowed() && !this.busy() && !this.needsRefresh() && !this.blockReason(); }
  async requestRemove(assignmentId: string): Promise<void> {
    if (!this.canEdit() || !this.account().assignments.some(row => row.id === assignmentId)) return;
    const accountId = this.account().id;
    if (!await this.confirmation.ask({ message: this.translate.instant("access.assignments.removeConfirm"), titleKey: "confirmation.removeTitle", confirmKey: "confirmation.remove", tone: "danger" })) return;
    if (this.account().id !== accountId) return;
    if (this.canEdit() && this.account().assignments.some(row => row.id === assignmentId)) this.assignmentRemoved.emit(assignmentId);
  }
  canRecoverQa(): boolean {
    return this.writeAllowed() && !this.busy() && !this.needsRefresh() &&
      this.account().isInvitation === true && this.account().qaRecoveryAvailable === true;
  }

  sites() { return this.workspace.sites(); }
  availablePrograms() { return this.siteId ? this.workspace.sitePrograms(this.siteId) : []; }
  cohorts() {
    if (!this.siteId) return [];
    const rows = this.workspace.siteCohorts(this.siteId);
    if (!this.programId) return [];
    return rows.filter((c) => c.programId === this.programId && !!c.apiId && c.status !== "completed" && c.status !== "cancelled");
  }
  roleKey(role: MembershipRole): string { return `access.assignments.roles.${role}`; }
  scopeKey(scope: MembershipScope): string { return `access.assignments.scopes.${scope}`; }
  organizationName(id?: string): string { return this.workspace.organizations().find((x) => x.id === id || x.apiId === id)?.shortName ?? ""; }
  siteName(id?: string): string { return this.workspace.sites().find((x) => x.id === id || x.apiId === id)?.name ?? ""; }
  programName(id?: string): string {
    if (!id) return "";
    for (const site of this.workspace.sites()) { const x = this.workspace.sitePrograms(site.id).find((p) => p.id === id || p.apiId === id); if (x) return x.name ?? ""; }
    return "";
  }
  cohortName(id?: string): string {
    if (!id) return "";
    for (const site of this.workspace.sites()) { const x = this.workspace.siteCohorts(site.id).find((c) => c.id === id || c.apiId === id); if (x) return x.shortName ?? x.name ?? ""; }
    return "";
  }
  onScopeChange(): void {
    this.initializeSelection();
  }

  onOrganizationChange(): void {
    this.siteId = this.sites()[0]?.id ?? "";
    this.onSiteChange();
  }

  onSiteChange(): void {
    this.programId = this.availablePrograms()[0]?.id ?? "";
    this.onProgramChange();
  }

  onProgramChange(): void {
    this.cohortId = ""; // A new program requires an explicit cohort choice.
  }

  alreadyAssigned(): boolean {
    const cohort = this.cohorts().find(row => row.id === this.cohortId);
    if (!cohort) return false;
    const role = this.account().role === "pedagogical_manager" ? "trainer" : this.account().role;
    return this.account().assignments.some(row => (row.active || row.warningKey === "ACCESS_ASSIGNMENT_WAITING_FOR_CAPACITY") && row.role === role &&
      (row.cohortId === cohort.id || row.cohortId === cohort.apiId));
  }

  canAdd(): boolean {
    if (!this.canEdit() || this.scope !== "cohort" || !this.organizationId || this.alreadyAssigned()) return false;
    return this.organizations.some(row => row.id === this.organizationId && !!row.apiId) &&
      this.sites().some(row => row.id === this.siteId && !!row.apiId) &&
      this.availablePrograms().some(row => row.id === this.programId && !!row.apiId) &&
      this.cohorts().some(row => row.id === this.cohortId && !!row.apiId);
  }

  private initializeSelection(): void {
    this.organizationId = this.workspace.organization()?.id ?? "";
    if (!this.sites().some(x => x.id === this.siteId)) this.siteId = this.sites()[0]?.id ?? "";
    if (!this.availablePrograms().some(x => x.id === this.programId)) this.programId = this.availablePrograms()[0]?.id ?? "";
    // Only preselect the already selected workspace cohort if it belongs to this site/program.
    if (!this.cohorts().some(x => x.id === this.cohortId)) this.cohortId = "";
    this.examSessionId = "";
  }

  add(): void {
    if (!this.canAdd()) return;
    const membership: WorkspaceMembership = {
      id: "", userId: this.account()?.id ?? "", role: this.account().role, scope: this.scope, active: true,
      organizationId: this.scope === "platform" ? "" : this.organizationId,
      siteId: ["site", "program", "cohort", "exam"].includes(this.scope) ? this.siteId : "",
      programId: ["program", "cohort", "exam"].includes(this.scope) ? this.programId : "",
      cohortId: ["cohort", "exam"].includes(this.scope) ? this.cohortId : "",
      examSessionId: this.scope === "exam" ? this.examSessionId.trim() : "",
    };
    this.assignmentAdded.emit(membership);
    // Parent owns the asynchronous write and verification; a failed write leaves this form open.
  }
}
