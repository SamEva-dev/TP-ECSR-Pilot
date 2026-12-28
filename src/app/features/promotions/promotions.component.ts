import { BillingFeedback } from "../billing/billing-feedback";
import billingCopy from "../billing/billing.json";
import { WorkspaceContextOverlayService } from "../../core/workspace/workspace-context-overlay.service";
import { ConfirmationService } from "../../core/confirmation/confirmation.service";
import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { apiErrorCode } from "../../core/errors/api-error-code";
import { FormsModule } from "@angular/forms";
import { PedagoraAccessApiService } from "../../core/access/pedagora-access-api.service";
import { TrainingCatalogApiService } from "../../core/training/training-catalog-api.service";
import { RouterLink } from "@angular/router";
import { SessionService } from "../../core/session/session.service";
import { CohortApiStoreService } from "../../core/api-data/cohort-api-store.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { ReferentialApiStoreService } from "../../core/api-data/referential-api-store.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";
import type { ContextualPromotionSummary } from "../../core/models/contextual-promotions.models";
import type { WorkspaceCohort } from "../../core/models/workspace.models";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { CohortCapacityQueueComponent } from "../../shared/ui/cohort-capacity-queue.component";
import { ProgressBarComponent } from "../../shared/ui/progress-bar.component";
import {
  CreatePromotionDrawerComponent,
  type CreatePromotionPayload,
} from "./create-promotion-drawer/create-promotion-drawer.component";

type CopyField = "site" | "name" | "code" | "start" | "end" | "capacity" | "manager";

type EditField = "name" | "start" | "end" | "capacity";

type PromotionStatusFilter = "all" | WorkspaceCohort["status"];

@Component({
  selector: "app-promotions",
  imports: [RouterLink, FormsModule, TranslatePipe, ProgressBarComponent, CreatePromotionDrawerComponent, CohortCapacityQueueComponent],
  templateUrl: "./promotions.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PromotionsComponent {
  private readonly confirmation = inject(ConfirmationService);
  readonly workspace = inject(WorkspaceContextService);
  private readonly session = inject(SessionService);
  private readonly cohortsApi = inject(TrainingCatalogApiService);
  private readonly accessApi = inject(PedagoraAccessApiService);
  readonly copying = signal(false);
  readonly copySource = signal<ContextualPromotionSummary | null>(null);
  readonly copyError = signal("");
  readonly copySubmitted = signal(false);
  readonly copyNotice = signal("");
  readonly copiedPromotionKey = signal("");
  readonly copyManagers = signal<{ id: string; name: string }[]>([]);
  copySiteId = "";
  copyName = "";
  copyAutoCode = true;
  copyCode = "";
  copyStart = "";
  copyEnd = "";
  copyCapacity: number | null = 1;
  copyManagerId = "";
  readonly copyDestinations = computed(() => {
    const source = this.copySource();
    if (!source) return [];
    return this.workspace.sites().filter(site => site.organizationId === source.organizationId &&
      !!this.workspace.offeringForSiteProgram(site.id, source.programId));
  });
  readonly access = inject(AccessPolicyService);
  private readonly translate = inject(TranslateService);
  readonly store = inject(CohortApiStoreService);
  readonly referentials = inject(ReferentialApiStoreService);
  readonly editSource = signal<ContextualPromotionSummary | null>(null);
  readonly savingEdit = signal(false);
  readonly editError = signal("");
  readonly editedPromotionName = signal("");
  editName = "";
  editStart = "";
  editEnd = "";
  editCapacity: number | null = 1;
  readonly editSubmitted = signal(false);
  private editContext = "";
  private contextKey(): string {
    const s = this.workspace.selection();
    const actor = this.session.session();
    return JSON.stringify([actor?.userId, actor?.organizationId, s.organizationId, s.siteId, s.programId, s.cohortId]);
  }
  private copyContext = "";
  private readonly contextOverlay = inject(WorkspaceContextOverlayService);
  readonly creationContextIssue = computed(() => {
    if (this.workspace.remoteWorkspaceError()) return "contextGuidance.loadError";
    if (!this.workspace.remoteWorkspaceLoaded()) return "contextGuidance.loading";
    if (!this.workspace.organization()) return "contextGuidance.selectOrganization";
    if (!this.workspace.site()) return "contextGuidance.selectSite";
    if (!this.workspace.programs().length) return "contextGuidance.noPrograms";
    if (!this.workspace.program()) return "contextGuidance.selectProgram";
    if (!this.workspace.program()?.active || !this.workspace.activeOfferingForContext()?.apiId) return "contextGuidance.inactiveProgram";
    return "";
  });
  readonly emptyMessage = computed(() => this.store.loadError() ? "contextGuidance.loadError" : this.store.loading() ? "contextGuidance.loading" : this.creationContextIssue() || (this.statusFilter() !== "all" ? "contextGuidance.noResults" : "promotions.contextual.empty.description"));
  promotionApiId(id: string): string {
    return this.workspace.contextCohorts().find(x => x.id === id || x.apiId === id)?.apiId ?? "";
  }
  openWorkContext(): void { this.contextOverlay.requestOpen(); }
  readonly drawerOpen = signal(false);
  readonly createdPromotionName = signal("");
  readonly creatingPromotion = signal(false);
  readonly createError = signal("");
  private createContext = "";
  readonly statusFilter = signal<PromotionStatusFilter>("all");

  readonly siteProgramPromotions = computed(() =>
    [...this.store.promotions()]
      .filter(item => {
        const selection = this.workspace.selection();
        return item.organizationId === selection.organizationId &&
          (!selection.siteId || item.siteId === selection.siteId) &&
          (!selection.programId || item.programId === selection.programId) &&
          (!selection.cohortId || item.id === selection.cohortId);
      })
      .sort((a, b) => b.start.localeCompare(a.start)),
  );

  readonly filteredPromotions = computed(() => {
    const filter = this.statusFilter();
    return this.siteProgramPromotions().filter((item) => filter === "all" || item.status === filter);
  });

  readonly counts = computed(() => ({
    all: this.siteProgramPromotions().length,
    active: this.siteProgramPromotions().filter((item) => item.status === "active").length,
    planned: this.siteProgramPromotions().filter((item) => item.status === "planned").length,
    completed: this.siteProgramPromotions().filter((item) => item.status === "completed").length,
    draft: this.siteProgramPromotions().filter((item) => item.status === "draft").length,
  }));

  readonly activeStudents = computed(() =>
    this.siteProgramPromotions()
      .filter((item) => item.status === "active")
      .reduce((total, item) => total + this.number(item.studentCount), 0),
  );

  readonly referentialTitleKey = computed(() => this.workspace.cohort()
    ? "promotions.contextual.kpi.associatedReferential"
    : "promotions.contextual.kpi.referential");

  readonly referentialLabel = computed(() => {
    const program = this.workspace.program();
    if (!program?.apiId) return this.translate.instant("promotions.contextual.kpi.selectProgram");
    const cohort = this.workspace.cohort();
    const versions = this.referentials.items().filter(item => item.programApiId === program.apiId);
    const matches = cohort
      ? versions.filter(item => item.apiId === cohort.referentialVersionId)
      : versions.filter(item => item.status === "active");
    if (matches.length) return matches.map(item =>
      [item.certificationCode || item.code, item.version].filter(Boolean).join(" — "),
    ).join(" · ");
    if (this.referentials.loading()) return this.translate.instant("promotions.contextual.kpi.loading");
    if (this.referentials.loadError()) return this.translate.instant("promotions.contextual.kpi.unavailable");
    return this.translate.instant(cohort ? "promotions.contextual.kpi.unavailable" : "promotions.contextual.kpi.noActiveReferential");
  });

  referenceVolumeLabel(promotion: ContextualPromotionSummary): string {
    const program = this.workspace.program();
    const version = program?.apiId && program.id === promotion.programId
      ? this.referentials.items().find(item => item.programApiId === program.apiId &&
          item.apiId === promotion.referentialVersionId)
      : undefined;
    return version && Number.isFinite(version.totalHours)
      ? this.metricValue(version.totalHours, " h")
      : "—";
  }

  siteTooltip(promotion: ContextualPromotionSummary): string {
    const site = this.workspace.sites().find(item => item.id === promotion.siteId &&
      item.organizationId === promotion.organizationId);
    return [site?.code, promotion.siteName].filter(Boolean).join(" — ");
  }

  async openCopy(item: ContextualPromotionSummary): Promise<void> {
    if (!this.access.can("promotions.create") || this.copying() || this.savingEdit()) return;
    this.copyNotice.set("");
    this.copiedPromotionKey.set("");
    this.copyContext = this.contextKey();
    this.copySource.set(item);
    this.copySubmitted.set(false);
    this.copyError.set("");
    this.copySiteId = item.siteId;
    this.copyName = item.name;
    this.copyAutoCode = true;
    this.copyCode = "";
    this.copyStart = item.start;
    this.copyEnd = item.end;
    this.copyCapacity = Math.max(1, item.capacity);
    this.copyManagerId = "";
    this.copyManagers.set([]);
    try {
      const members = await this.accessApi.membersWithRole("pedagogical_manager");
      if (this.copySource()?.id !== item.id || this.copyContext !== this.contextKey()) return;
      this.copyManagers.set((members ?? [])
        .filter(m => m.status === "Active" && !m.isInvitation)
        .map(m => ({ id: m.id, name: `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || m.email }))
        .filter(m => !!m.id));
    } catch {
      this.copyError.set(this.translate.instant("promotions.copy.managersUnavailable"));
    }
  }

  closeCopy(): void {
    if (this.copying()) return;
    this.copySource.set(null);
    this.copyError.set("");
  }

  copyFieldError(field: CopyField): string {
    const prefix = "promotions.copy.validation.";
    switch (field) {
      case "site":
        if (!this.copySiteId || !this.copyDestinations().some(site => site.id === this.copySiteId)) return prefix + "siteRequired";
        break;
      case "name":
        if (!this.copyName.trim()) return prefix + "nameRequired";
        if (this.copyName.trim().length > 80) return prefix + "nameLength";
        break;
      case "code":
        if (this.copyAutoCode) return "";
        if (!this.copyCode.trim()) return prefix + "codeRequired";
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/.test(this.copyCode.trim())) return prefix + "codeFormat";
        break;
      case "start":
        if (!this.copyStart) return prefix + "startRequired";
        break;
      case "end":
        if (!this.copyEnd) return prefix + "endRequired";
        if (this.copyStart && this.copyEnd < this.copyStart) return prefix + "dateOrder";
        break;
      case "capacity":
        if (this.copyCapacity === null || !Number.isFinite(this.copyCapacity)) return prefix + "capacityRequired";
        if (!Number.isInteger(this.copyCapacity)) return prefix + "capacityInteger";
        if (this.copyCapacity < 1 || this.copyCapacity > 500) return prefix + "capacityRange";
        break;
      case "manager":
        if (!this.copyManagers().some(manager => manager.id === this.copyManagerId)) return prefix + "managerRequired";
        break;
    }
    return "";
  }

  visibleCopyError(field: CopyField): string {
    return this.copySubmitted() ? this.copyFieldError(field) : "";
  }

  async submitCopy(): Promise<void> {
    const source = this.copySource();
    if (!source || this.copying() || !this.access.can("promotions.create")) return;
    if (this.copyContext !== this.contextKey()) {
      this.copyError.set(this.translate.instant("promotions.edit.contextChanged"));
      return;
    }
    const offering = this.workspace.offeringForSiteProgram(this.copySiteId, source.programId);
    const version = this.referentials.items().find(r =>
      r.id === source.referentialVersionId || r.apiId === source.referentialVersionId);
    const manager = this.copyManagers().find(m => m.id === this.copyManagerId);
    const code = this.copyAutoCode ? this.store.createCode(this.copyName, this.copyStart) : this.copyCode.trim();
    const name = this.copyName.trim();
    this.copySubmitted.set(true);
    this.copyError.set("");
    const capacity = this.copyCapacity;
    if (capacity === null || (["site", "name", "code", "start", "end", "capacity", "manager"] as const).some(field => this.copyFieldError(field))) return;
    if (!offering?.apiId) {
      this.copyError.set(this.translate.instant("promotions.copy.noOffering"));
      return;
    }
    if (!version?.apiId || version.status !== "active") {
      this.copyError.set(this.translate.instant("promotions.copy.validation.referentialInactive"));
      return;
    }
    if (!manager) return;
    const organizationApiId = this.workspace.organization()?.apiId;
    this.copying.set(true);
    this.copyError.set("");
    try {
      const destination = this.workspace.sites().find(site => site.id === this.copySiteId);
      const created = await this.cohortsApi.createCohort({
        programOfferingId: offering.apiId,
        referentialVersionId: version.apiId,
        code,
        name,
        startDate: this.copyStart,
        endDate: this.copyEnd,
        capacity,
        pedagogicalManagerAuthGateUserId: manager.id,
        pedagogicalManagerDisplayName: manager.name,
        externalKey: null,
        initialStatus: "draft",
      });
      // Only a committed server resource counts as success.
      if (!created?.id || created.organizationId !== organizationApiId || created.siteId !== destination?.apiId ||
          created.programOfferingId !== offering.apiId || created.referentialVersionId !== version.apiId) {
        this.copyError.set(this.translate.instant("promotions.copy.unexpectedResponse"));
        return;
      }
      this.copySource.set(null);
      if (this.copyContext !== this.contextKey()) return;
      this.createdPromotionName.set(created.name);
      const sameSite = created.siteId === this.workspace.site()?.apiId;
      if (sameSite) {
        try {
          // Insert only the committed, authorized response into the current list.
          this.copiedPromotionKey.set(this.store.acceptSavedCopy(created) ?? "");
          // Duplication returns to the formation list, rather than hiding one of
          // the two rows behind the selected source or draft cohort context.
          this.showProgramPromotions();
          this.copyContext = this.contextKey();
        } catch {
          // The POST already succeeded. An error applying the local snapshot
          // must never be treated as a rejected duplication.
          this.copyNotice.set(this.translate.instant("promotions.api.refreshFailed"));
        }
      }
      const refreshContext = this.contextKey();
      try {
        await this.workspace.reload();
        if (refreshContext !== this.contextKey()) return;
        // Do not skip the list read when the workspace read fails.
        const workspaceFailed = this.workspace.remoteWorkspaceError();
        const refreshed = await this.store.reload();
        if (refreshContext !== this.contextKey()) return;
        if (workspaceFailed || !refreshed) {
          this.copyNotice.set(this.translate.instant("promotions.api.refreshFailed"));
        } else {
          this.copyNotice.set(sameSite ? "" : this.translate.instant("promotions.copy.otherSite", { site: destination?.name ?? "" }));
        }
      } catch {
        if (refreshContext === this.contextKey())
          this.copyNotice.set(this.translate.instant("promotions.api.refreshFailed"));
      }
    } catch (error: unknown) {
      const code = apiErrorCode(error);
      this.copyError.set(this.translate.instant(code === "COHORT_CODE_ALREADY_EXISTS"
        ? "promotions.api.duplicateCode" : "promotions.copy.failed"));
    } finally {
      this.copying.set(false);
    }
  }

  canOpenCopiedPromotion(): boolean {
    return !!this.copiedPromotionKey() && this.copyContext === this.contextKey() &&
      this.workspace.cohorts().some(item => item.id === this.copiedPromotionKey());
  }

  openCopiedPromotion(): void {
    if (!this.canOpenCopiedPromotion()) return;
    const cohort = this.workspace.cohorts().find(item => item.id === this.copiedPromotionKey());
    if (!cohort) return;
    this.setStatusFilter("draft");
    this.workspace.selectCohort(cohort.id);
    this.copiedPromotionKey.set("");
  }

  canEdit(item: ContextualPromotionSummary): boolean {
    return this.access.can("promotions.manage") && item.status !== "completed" && item.status !== "cancelled";
  }

  openEdit(item: ContextualPromotionSummary): void {
    if (!this.canEdit(item) || this.savingEdit() || this.copying()) return;
    this.editContext = this.contextKey();
    this.editName = item.name;
    this.editStart = item.start;
    this.editEnd = item.end;
    this.editCapacity = item.capacity;
    this.editError.set("");
    this.editedPromotionName.set("");
    this.editSubmitted.set(false);
    this.editSource.set(item);
  }

  closeEdit(): void {
    if (!this.savingEdit()) this.editSource.set(null);
  }

  editFieldError(field: EditField): string {
    const prefix = "promotions.edit.validation.";
    switch (field) {
      case "name":
        if (!this.editName) return prefix + "nameRequired";
        if (!this.editName.trim()) return prefix + "nameBlank";
        if (this.editName.trim().length > 200) return prefix + "nameLength";
        break;
      case "start":
        if (!this.editStart) return prefix + "startRequired";
        break;
      case "end":
        if (!this.editEnd) return prefix + "endRequired";
        if (this.editStart && this.editEnd < this.editStart) return prefix + "dateOrder";
        break;
      case "capacity":
        if (this.editCapacity === null || !Number.isFinite(this.editCapacity)) return prefix + "capacityRequired";
        if (!Number.isInteger(this.editCapacity)) return prefix + "capacityInteger";
        if (this.editCapacity < 1 || this.editCapacity > 500) return prefix + "capacityRange";
        break;
    }
    return "";
  }

  visibleEditError(field: EditField): string {
    return this.editSubmitted() ? this.editFieldError(field) : "";
  }

  async submitEdit(): Promise<void> {
    const source = this.editSource();
    if (!source || this.savingEdit() || !this.canEdit(source)) return;
    if (this.editContext !== this.contextKey()) {
      this.editError.set(this.translate.instant("promotions.edit.contextChanged"));
      return;
    }
    this.editSubmitted.set(true);
    this.editError.set("");
    const capacity = this.editCapacity;
    if (capacity === null || (["name", "start", "end", "capacity"] as const).some(field => this.editFieldError(field))) return;
    this.savingEdit.set(true);
    this.editError.set("");
    try {
      const saved = await this.store.update(source.id, {
        name: this.editName.trim(), startDate: this.editStart, endDate: this.editEnd,
        capacity, status: source.status,
      });
      if (!saved) {
        if (this.editContext !== this.contextKey()) return;
        const code = this.store.updateErrorCode?.();
        this.editError.set(this.translate.instant(code === "COHORT_CAPACITY_BELOW_ENROLLMENT_COUNT"
          ? "promotions.edit.capacityBelowOccupied" : "promotions.edit.failed"));
        return;
      }
      this.editSource.set(null);
      if (this.editContext === this.contextKey()) this.editedPromotionName.set(saved.name);
    } finally { this.savingEdit.set(false); }
  }

  openCreateDrawer(): void {
    if (!this.access.can("promotions.create") || this.creatingPromotion()) return;
    if (this.creationContextIssue()) { this.openWorkContext(); return; }
    this.createContext = this.contextKey();
    this.createError.set("");
    this.createdPromotionName.set("");
    void this.referentials.reload();
    this.drawerOpen.set(true);
  }

  closeCreateDrawer(): void {
    if (this.creatingPromotion()) return;
    this.drawerOpen.set(false);
  }

  showProgramPromotions(): void {
    const program = this.workspace.program();
    if (!program || this.workspace.isLocked()) return;
    if (this.workspace.cohort()) this.workspace.selectProgram(program.id);
    this.setStatusFilter("all");
  }

  setStatusFilter(filter: PromotionStatusFilter): void {
    this.statusFilter.set(filter);
  }

  selectPromotion(item: ContextualPromotionSummary): void {
    const cohort = this.workspace.cohorts().find((candidate) => candidate.id === item.id);
    if (cohort) this.workspace.selectCohort(cohort.id);
  }

  async deletePromotion(item: ContextualPromotionSummary): Promise<void> {
    if (!this.access.can("promotions.delete")) return;
    const confirmed = await this.confirmation.ask({ message: this.translate.instant("promotions.delete.confirm", { name: item.name }), titleKey: "confirmation.deleteTitle", confirmKey: "confirmation.delete", tone: "danger", subject: item.name });
    if (!confirmed || !this.access.can("promotions.delete")) return;
    await this.store.delete(item.id);
  }

  private readonly quotaFeedback = inject(BillingFeedback);

  async createPromotion(payload: CreatePromotionPayload): Promise<void> {
    if (this.creatingPromotion() || !this.access.can("promotions.create")) return;
    if (this.creationContextIssue() || this.createContext !== this.contextKey()) {
      this.createError.set(this.translate.instant("promotions.edit.contextChanged"));
      return;
    }
    this.createError.set("");
    this.creatingPromotion.set(true);
    try {
      const created = await this.store.create({
        name: payload.name,
        code: payload.code,
        startDate: payload.startDate,
        endDate: payload.endDate,
        capacity: payload.studentCount,
        referentialVersionId: payload.referentialVersionId,
        status: payload.status,
        managerUserId: payload.managerUserId,
        managerDisplayName: payload.manager,
      });
      if (this.createContext !== this.contextKey()) {
        this.drawerOpen.set(false);
        return;
      }
      if (!created) {
        if (this.quotaFeedback.issue().startsWith("BILLING_")) {
          this.createError.set(billingCopy[this.translate.locale()].contact);
          return;
        }
        this.createError.set(this.translate.instant("promotions.api.createFailed"));
        return;
      }
      this.drawerOpen.set(false);
      this.statusFilter.set("all");
      this.createdPromotionName.set(created.name);
      setTimeout(() => {
        if (this.createdPromotionName() === created.name) this.createdPromotionName.set("");
      }, 8000);
    } finally {
      this.creatingPromotion.set(false);
    }
  }

  formatDate(value: string): string {
    if (!value) return "";
    const [year = "", month = "", day = ""] = value.split("-");
    return year && month && day ? `${day}/${month}/${year}` : "";
  }

  statusClass(status: WorkspaceCohort["status"]): string {
    switch (status) {
      case "active":
        return "bg-[#dff7e5] text-[#178344]";
      case "planned":
        return "bg-[#e7f2ff] text-[#2a64a2]";
      case "draft":
        return "bg-[#fff3d8] text-[#8b650e]";
      case "completed":
      case "cancelled":
        return "bg-[#eef0f4] text-[#5d6878]";
    }
  }

  statusIcon(status: WorkspaceCohort["status"]): string {
    switch (status) {
      case "active":
        return "ph-play-circle";
      case "planned":
      case "draft":
        return "ph-calendar-plus";
      case "completed":
        return "ph-check-circle";
      case "cancelled":
        return "ph-x-circle";
    }
  }

  metricValue(value: number, suffix = ""): string {
    return `${this.number(value).toLocaleString("fr-FR")}${suffix}`;
  }

  learnerInitials(firstName: string, lastName: string): string {
    return `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase();
  }

  learnerStatusClass(status: "good" | "warning" | "late"): string {
    return status === "good"
      ? "bg-[#d8f8df] text-[#18a547]"
      : status === "warning"
        ? "bg-[#fff1d2] text-[#a16a00]"
        : "bg-[#ffe3e3] text-[#c33c3c]";
  }

  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
}
