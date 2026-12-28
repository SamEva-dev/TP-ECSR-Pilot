import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { apiErrorCode } from "../errors/api-error-code";
import { hasRecordedActivity, organizationAccessStatus } from "../models/student-display-state";
import type { ContextualPromotionSummary } from "../models/contextual-promotions.models";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { SessionService } from "../session/session.service";
import { RealtimeService } from "../realtime/realtime.service";
import { ReportingApiService } from "../reporting/reporting-api.service";
import type { CohortDashboard, CohortLearnerDashboard } from "../reporting/reporting.models";
import { TrainingCatalogApiService, type CohortResponse, type UpdateCohortRequest, type CohortCapacityQueueSnapshot } from "../training/training-catalog-api.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";
import { ReferentialApiStoreService } from "./referential-api-store.service";

@Injectable({ providedIn: "root" })
export class CohortApiStoreService {
  private readonly api = inject(TrainingCatalogApiService);
  private readonly session = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly referentials = inject(ReferentialApiStoreService);
  private readonly reporting = inject(ReportingApiService);
  private readonly realtime = inject(RealtimeService);
  private readonly notifications = inject(ApplicationNotificationService);

  private readonly rowsSignal = signal<CohortResponse[]>([]);
  private readonly dashboardsSignal = signal<Record<string, CohortDashboard>>({});
  private readonly learnersSignal = signal<Record<string, CohortLearnerDashboard[]>>({});
  private readonly capacityQueues = signal<Record<string, CohortCapacityQueueSnapshot>>({});
  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly updateErrorCode = signal("");
  private generation = 0;
  private request = 0;
  private latestReload?: { generation: number; request: number; scope: string; promise: Promise<boolean> };
  // Workspace refreshes replace DTO objects even when the scope did not change.
  // A stable scalar scope avoids clearing and reloading the same list on each DTO replacement.
  private readonly scopeKey = computed(() => {
    const actor = this.session.session();
    const filters = this.currentFilters();
    return JSON.stringify([actor?.userId ?? "", actor?.organizationId ?? "",
      filters.organizationId, filters.siteId, filters.programId, this.workspace.remoteWorkspaceLoaded()]);
  });

  readonly promotions = computed<ContextualPromotionSummary[]>(() => {
    const organization = this.workspace.organization();
    const site = this.workspace.site();
    const program = this.workspace.program();
    if (!organization || !site || !program) return [];

    const offeringId = this.workspace.activeOfferingForContext()?.apiId;
    if (!offeringId) return [];
    return this.rowsSignal().filter(row => row.organizationId === organization.apiId &&
      row.siteId === site.apiId && row.programOfferingId === offeringId).map((row) => {
      const referential = this.referentials.items().find(
        (item) => item.apiId === this.text(row.referentialVersionId) && item.programApiId === program.apiId,
      );
      const dashboard = this.dashboardsSignal()[this.text(row.id)];
      const learnerRows = (this.learnersSignal()[this.text(row.id)] ?? []).filter((learner) => {
        const status = this.text(learner?.enrollmentStatus).toLowerCase();
        return status !== "withdrawn" && status !== "cancelled";
      });
      const learnerCount = learnerRows.length || this.number(row.learnerCount);
      const capacity = this.number(row.capacity);
      const displayedStudents = learnerCount;
      const referenceHours = this.number(referential?.totalHours);
      const plannedHours = dashboard
        ? Math.round(this.number(dashboard.plannedMinutes) / 60)
        : referenceHours * displayedStudents;
      const completedHours = dashboard
        ? Math.round(this.number(dashboard.deliveredMinutes) / 60)
        : 0;

      return {
        id: this.text(row.key) || this.text(row.id),
        offeringId: this.offeringKey(row.programOfferingId),
        organizationId: this.text(organization.id),
        organizationName: this.text(organization.name),
        siteId: this.text(site.id),
        siteName: this.text(site.name),
        siteCity: this.text(site.city),
        programId: this.text(program.id),
        programName: this.text(program.name),
        programCode: this.text(program.code),
        programIcon: this.text(program.icon),
        referentialVersionId: this.text(row.referentialVersionId),
        referentialVersion: this.text(referential?.version),
        referentialCode: this.text(referential?.code),
        name: this.text(row.name),
        shortName: this.text(row.code),
        start: this.text(row.startDate),
        end: this.text(row.endDate),
        status: this.status(row.status),
        studentCount: displayedStudents,
        capacity,
        students: learnerRows.map((learner) => this.learnerSummary(learner)),
        capacityQueue: this.capacityQueues()[this.text(row.id)],
        manager: this.text(row.pedagogicalManagerDisplayName),
        plannedHours,
        completedHours,
        remainingHours: Math.max(0, plannedHours - completedHours),
        catchupHours: this.round1(learnerRows.reduce((sum, learner) => sum + this.number(learner.catchupMinutes), 0) / 60),
        attendanceRate: dashboard
          ? this.number(dashboard.attendanceRate)
          : this.average(learnerRows.map((learner) => this.number(learner.attendanceRate))),
        averageProgress: dashboard
          ? this.number(dashboard.averageCompetencyProgress)
          : this.average(learnerRows.map((learner) => this.number(learner.averageCompetencyProgress))),
      };
    });
  });

  constructor() {
    effect(() => {
      this.scopeKey();
      untracked(() => {
        const actor = this.session.session();
        const filters = this.currentFilters();
        const generation = ++this.generation;
        this.rowsSignal.set([]);
        this.dashboardsSignal.set({});
        this.learnersSignal.set({});
        this.capacityQueues.set({});
        this.loadError.set(false);
        this.loading.set(false);
        if (actor?.userId && this.workspace.remoteWorkspaceLoaded() && filters.organizationId && filters.siteId && filters.programId)
          void this.reload(generation, filters);
      });
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event || !(/^pedagora\.training\.(cohort|enrollment)\./.test(event.typeKey) ||
          event.typeKey.startsWith("pedagora.access.member.") || event.typeKey.startsWith("pedagora.access.invitation."))) return;
      untracked(() => {
        if (this.workspace.remoteWorkspaceLoaded()) void this.reload();
      });
    });
  }

  reload(
    generation = this.generation,
    filters = this.currentFilters(),
  ): Promise<boolean> {
    const scope = this.scopeKey();
    const current = this.currentFilters();
    if (generation !== this.generation || filters.organizationId !== current.organizationId ||
        filters.siteId !== current.siteId || filters.programId !== current.programId) return Promise.resolve(false);
    if (!filters.organizationId || !filters.siteId || !filters.programId) {
      ++this.request;
      this.rowsSignal.set([]);
      this.dashboardsSignal.set({});
      this.learnersSignal.set({});
        this.capacityQueues.set({});
      this.loading.set(false);
      return Promise.resolve(true);
    }
    const request = ++this.request;
    const sameScope = () => generation === this.generation && scope === this.scopeKey();
    const isCurrent = () => sameScope() && request === this.request;
    const followLatest = (): Promise<boolean> | boolean => {
      const latest = this.latestReload;
      // A newer read in the very same scope is not a failed read. Its real
      // result is authoritative. Never follow a request from another tenant.
      return sameScope() && latest?.scope === scope && latest.generation === generation &&
        latest.request > request && latest.request === this.request ? latest.promise : false;
    };
    this.loading.set(true);
    const run = async (): Promise<boolean> => {
      try {
        const rows = await this.api.list(filters);
        if (!isCurrent()) return followLatest();
        const offeringId = this.workspace.activeOfferingForContext()?.apiId;
        const safeRows = Array.isArray(rows) ? rows.map(row => this.normalize(row)).filter(row =>
          row.organizationId === filters.organizationId && row.siteId === filters.siteId &&
          row.programOfferingId === offeringId) : [];
        this.rowsSignal.set(safeRows);
        this.loadError.set(false);
        await this.loadDashboards(safeRows, generation, request);
        return isCurrent() ? true : followLatest();
      } catch {
        if (!isCurrent()) return followLatest();
        this.rowsSignal.set([]);
        this.dashboardsSignal.set({});
        this.learnersSignal.set({});
        this.capacityQueues.set({});
        this.loadError.set(true);
        this.notifications.error("promotions.api.loadFailed", "/promotions");
        return false;
      } finally {
        if (isCurrent()) this.loading.set(false);
      }
    };
    const promise = run();
    this.latestReload = { generation, request, scope, promise };
    return promise;
  }

  /** Apply a committed duplicate only in the current authorized offering. */
  acceptSavedCopy(dto: CohortResponse): string | null {
    const filters = this.currentFilters();
    const actor = this.session.session();
    if (!actor?.userId || !filters.programId || !dto.id || dto.organizationId !== filters.organizationId ||
        dto.siteId !== filters.siteId || dto.programOfferingId !== this.workspace.activeOfferingForContext()?.apiId) return null;
    const saved = this.normalize(dto);
    const key = this.workspace.applySavedCohort(saved);
    if (!key) return null;
    ++this.request;
    this.upsert(saved);
    return key;
  }

  async create(payload: {
    name: string;
    code?: string;
    startDate: string;
    endDate: string;
    capacity: number;
    referentialVersionId: string;
    status: CohortResponse["status"];
    managerUserId: string;
    managerDisplayName: string;
  }): Promise<CohortResponse | null> {
    const offering = this.workspace.activeOfferingForContext();
    const referential = this.referentials.items().find(
      (item) => item.id === payload.referentialVersionId || item.apiId === payload.referentialVersionId,
    );
    const selectedProgram = this.workspace.program();
    if (!offering?.apiId || !referential?.apiId || referential.status !== "active" ||
        !selectedProgram || (referential.programId !== selectedProgram.id && referential.programApiId !== selectedProgram.apiId) ||
        !this.text(payload.managerUserId).trim()) {
      this.notifications.error("promotions.api.invalidContext", "/promotions");
      return null;
    }

    const filters = this.currentFilters();
    const actor = this.session.session();
    if (!actor?.userId || !filters.organizationId || !filters.siteId || !filters.programId) return null;
    const sameContext = () => {
      const current = this.currentFilters();
      const session = this.session.session();
      return session !== null && session.userId === actor.userId && session.organizationId === actor.organizationId &&
        current.organizationId === filters.organizationId && current.siteId === filters.siteId &&
        current.programId === filters.programId && this.workspace.activeOfferingForContext()?.apiId === offering.apiId;
    };
    let saved: CohortResponse;
    try {
      const response = await this.api.createCohort({
        programOfferingId: offering.apiId,
        referentialVersionId: referential.apiId,
        code: payload.code?.trim() || this.createCode(payload.name, payload.startDate),
        name: this.text(payload.name).trim(),
        startDate: this.text(payload.startDate),
        endDate: this.text(payload.endDate),
        capacity: Math.max(1, this.number(payload.capacity)),
        pedagogicalManagerAuthGateUserId: this.text(payload.managerUserId) || null,
        pedagogicalManagerDisplayName: this.text(payload.managerDisplayName) || null,
        externalKey: null,
        initialStatus: payload.status === "draft" ? "draft" : this.initialStatusFromDates(payload.startDate, payload.endDate),
      });
      if (!response?.id || response.organizationId !== filters.organizationId ||
          response.siteId !== filters.siteId || response.programOfferingId !== offering.apiId ||
          response.referentialVersionId !== referential.apiId) {
        if (sameContext()) this.notifications.error("promotions.api.invalidResponse", "/promotions");
        return null;
      }
      saved = this.normalize(response);
    } catch (error: unknown) {
      if (sameContext()) {
        const code = apiErrorCode(error);
        if (code.startsWith("BILLING_")) return null;
        this.notifications.error(code === "ORGANIZATION_ONBOARDING_REQUIRED" ? "errors.ORGANIZATION_ONBOARDING_REQUIRED" : code === "COHORT_CODE_ALREADY_EXISTS" ? "promotions.api.duplicateCode" : "promotions.api.createFailed", "/promotions");
      }
      return null;
    }

    // Confirm the write immediately, even when workspace/reporting reads are slow.
    // Never insert a response into a different actor, organization, site or offering.
    if (sameContext()) {
      if (saved.status !== payload.status)
        this.notifications.error("promotions.api.initialStatusMismatch", "/promotions");
      try {
        if (this.workspace.applySavedCohort(saved)) {
          // Invalidate any list GET already in flight before the POST completed.
          ++this.request;
          this.upsert(saved);
        }
      } catch {
        this.notifications.error("promotions.api.refreshFailed", "/promotions");
      }
      void this.refreshAfterCreate(sameContext);
    }
    return saved;
  }

  private async refreshAfterCreate(sameContext: () => boolean): Promise<void> {
    // A read failure must never turn a committed POST into a failed creation.
    try {
      const workspaceReloaded = await this.reloadWorkspaceSafely();
      if (!sameContext()) return;
      const refreshed = await this.reload();
      if (sameContext() && (!workspaceReloaded || !refreshed))
        this.notifications.error("promotions.api.refreshFailed", "/promotions");
    } catch {
      if (sameContext()) this.notifications.error("promotions.api.refreshFailed", "/promotions");
    }
  }

  async update(id: string, payload: UpdateCohortRequest): Promise<CohortResponse | null> {
    this.updateErrorCode.set("");
    const row = this.rowsSignal().find(item => (item.key || item.id) === id || item.id === id);
    if (!row?.id) return null;
    const sameContext = () => this.currentFilters().organizationId === row.organizationId
      && this.currentFilters().siteId === row.siteId
      && this.workspace.program()?.apiId === programId;
    const programId = this.workspace.program()?.apiId;
    const generation = this.generation;
    let saved: CohortResponse;
    try {
      const response = await this.api.updateCohort(row.id, payload);
      if (response?.id !== row.id || response.organizationId !== row.organizationId ||
          response.siteId !== row.siteId || response.programOfferingId !== row.programOfferingId) {
        this.notifications.error("promotions.api.invalidResponse", "/promotions");
        return null;
      }
      saved = this.normalize(response);
    } catch (error: unknown) {
      const code = apiErrorCode(error);
      if (generation === this.generation && sameContext()) this.updateErrorCode.set(code || "");
      if (code.startsWith("BILLING_")) return null;
      this.notifications.error(code ? `backendErrors.${code}` : "promotions.edit.failed", "/promotions");
      return null;
    }
    if (generation === this.generation && sameContext()) {
      const applied = this.workspace.applySavedCohort(saved);
      if (applied) this.upsert(saved);
      const workspaceReloaded = await this.reloadWorkspaceSafely();
      const refreshed = sameContext() && await this.reload();
      if (sameContext() && applied && this.workspace.applySavedCohort(saved)
          && (!refreshed || !this.rowsSignal().some(item => item.id === saved.id))) this.upsert(saved);
      if (!workspaceReloaded || !refreshed) this.notifications.error("promotions.api.refreshFailed", "/promotions");
    }
    return saved;
  }

  async delete(id: string): Promise<boolean> {
    const row = this.rowsSignal().find((item) => (item.key || item.id) === id || item.id === id);
    if (!row?.id) return false;
    try {
      await this.api.deleteCohort(row.id);
      this.rowsSignal.update((items) => items.filter((item) => item.id !== row.id));
      // Deletion has committed: a failed or stale GET must not turn success into failure
      // or resurrect the deleted cohort in the current store.
      const workspaceReloaded = await this.reloadWorkspaceSafely();
      const refreshed = await this.reload();
      this.rowsSignal.update((items) => items.filter((item) => item.id !== row.id));
      if (!workspaceReloaded || !refreshed) this.notifications.error("promotions.api.refreshFailed", "/promotions");
      return true;
    } catch (error: any) {
      const code = typeof error?.error?.code === "string" ? error.error.code : typeof error?.code === "string" ? error.code : "";
      this.notifications.error(code ? `backendErrors.${code}` : "promotions.api.deleteFailed", "/promotions");
      return false;
    }
  }

  private async loadDashboards(rows: CohortResponse[], generation: number, request: number): Promise<void> {
    if (!rows.length) {
      this.dashboardsSignal.set({});
      this.learnersSignal.set({});
        this.capacityQueues.set({});
      return;
    }

    const settled = await Promise.all(
      rows.map(async (row) => {
        const [dashboard, learners, capacityQueue] = await Promise.allSettled([
          firstValueFrom(this.reporting.cohortDashboard(row.id)),
          firstValueFrom(this.reporting.cohortLearners(row.id)),
          this.api.capacityQueue(row.id),
        ]);
        return { dashboard, learners, capacityQueue };
      }),
    );
    if (generation !== this.generation || request !== this.request) return;

    const reports: Record<string, CohortDashboard> = {};
    const learnersByCohort: Record<string, CohortLearnerDashboard[]> = {};
    const queues: Record<string, CohortCapacityQueueSnapshot> = {};
    let failed = false;
    settled.forEach((result, index) => {
      const id = rows[index].id;
      if (result.dashboard.status === "fulfilled") reports[id] = result.dashboard.value;
      else failed = true;
      if (result.learners.status === "fulfilled") learnersByCohort[id] = Array.isArray(result.learners.value) ? result.learners.value : [];
      else { failed = true; learnersByCohort[id] = []; }
      if (result.capacityQueue.status === "fulfilled" && result.capacityQueue.value) queues[id] = result.capacityQueue.value;
    });
    this.dashboardsSignal.set(reports);
    this.learnersSignal.set(learnersByCohort);
    this.capacityQueues.set(queues);
    if (failed) this.notifications.error("promotions.api.metricsFailed", "/promotions");
  }

  capacityQueueFor(cohortApiId: string): CohortCapacityQueueSnapshot | undefined {
    return this.capacityQueues()[cohortApiId];
  }

  private async reloadWorkspaceSafely(): Promise<boolean> {
    try {
      await this.workspace.reload();
      return !this.workspace.remoteWorkspaceError();
    } catch {
      return false;
    }
  }

  private currentFilters(): { organizationId?: string; siteId?: string; programId?: string } {
    return {
      organizationId: this.workspace.organization()?.apiId ?? "",
      siteId: this.workspace.site()?.apiId ?? "",
      programId: this.workspace.program()?.apiId ?? "",
    };
  }

  private upsert(row: CohortResponse): void {
    this.rowsSignal.update((items) => {
      const index = items.findIndex((item) => item.id === row.id);
      return index < 0
        ? [row, ...items]
        : items.map((item, i) => (i === index ? row : item));
    });
  }

  private offeringKey(apiId: unknown): string {
    return this.text(apiId);
  }

  createCode(name: string, startDate: string): string {
    const slug = this.text(name)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 42);
    const year = /^\d{4}/.test(startDate) ? startDate.slice(0, 4) : "0000";
    const uid = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8).toUpperCase()
      : Date.now().toString(36).toUpperCase();
    return `${slug || "PROMO"}-${year}-${uid}`.slice(0, 64);
  }

  private normalize(row: CohortResponse): CohortResponse {
    return {
      id: this.text(row?.id),
      key: this.text(row?.key) || this.text(row?.id),
      organizationId: this.text(row?.organizationId),
      siteId: this.text(row?.siteId),
      programOfferingId: this.text(row?.programOfferingId),
      referentialVersionId: this.text(row?.referentialVersionId),
      code: this.text(row?.code),
      name: this.text(row?.name),
      startDate: this.text(row?.startDate),
      endDate: this.text(row?.endDate),
      capacity: this.number(row?.capacity),
      learnerCount: this.number(row?.learnerCount),
      pedagogicalManagerAuthGateUserId: this.text(row?.pedagogicalManagerAuthGateUserId) || null,
      pedagogicalManagerDisplayName: this.text(row?.pedagogicalManagerDisplayName),
      status: this.status(row?.status),
    };
  }

  /** Initial creation state is a calendar projection, never a lifecycle cancellation. */
  private initialStatusFromDates(startDate: string, endDate: string): "planned" | "active" | "completed" {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const part = (key: string) => parts.find((item) => item.type === key)?.value ?? "";
    const today = `${part("year")}-${part("month")}-${part("day")}`;
    return today < startDate ? "planned" : today > endDate ? "completed" : "active";
  }

  private status(value: unknown): CohortResponse["status"] {
    return value === "draft" || value === "active" || value === "completed" || value === "cancelled"
      ? value
      : "planned";
  }

  private learnerSummary(row: CohortLearnerDashboard) {
    const progress = this.round1(this.number(row?.averageCompetencyProgress));
    const catchupHours = this.round1(this.number(row?.catchupMinutes) / 60);
    const completedHours = this.round1(this.number(row?.completedMinutes) / 60);
    const enrollment = this.text(row?.enrollmentStatus).toLowerCase();
    const status: "good" | "warning" | "late" =
      catchupHours > 0 || this.number(row?.absentCount) > 0 || ["suspended", "withdrawn", "cancelled"].includes(enrollment)
        ? "late"
        : enrollment === "pending"
          ? "warning"
          : "good";
    return {
      enrollmentId: this.text(row?.enrollmentId),
      learnerProfileId: this.text(row?.learnerProfileId),
      firstName: this.text(row?.firstName),
      lastName: this.text(row?.lastName),
      progress,
      completedHours,
      catchupHours,
      status,
      enrollmentStatus: enrollment,
      organizationAccessStatus: organizationAccessStatus(row.organizationAccessStatus),
      activityRecorded: hasRecordedActivity(row),
    };
  }

  private average(values: number[]): number {
    if (!values.length) return 0;
    return this.round1(values.reduce((sum, value) => sum + this.number(value), 0) / values.length);
  }

  private round1(value: number): number {
    return Math.round(this.number(value) * 10) / 10;
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }

  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
}
