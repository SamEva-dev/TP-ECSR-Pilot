import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  untracked,
  inject,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { firstValueFrom } from "rxjs";
import { toSignal } from "@angular/core/rxjs-interop";
import { CertificationApiService } from "../../../core/certification/certification-api.service";
import type { CertificationScheme } from "../../../core/certification/certification.models";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { AccessPolicyService } from "../../../core/access/access-policy.service";
import { ReferentialApiStoreService } from "../../../core/api-data/referential-api-store.service";
import { ProgramApiStoreService } from "../../../core/api-data/program-api-store.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { apiErrorCode } from "../../../core/errors/api-error-code";
import type {
  ReferentialStatus,
  ReferentialVersionFormValue,
  VolumeCategory,
} from "../../../core/models/referentials.models";
import { DeaStructureComponent } from "../dea-structure/dea-structure.component";
import { DeaStructureApiService } from "../dea-structure/dea-structure-api.service";
import type { DeaStructureDocument } from "../dea-structure/dea-structure.models";
import { isDeaComplete, isDeaDocumentShape, rowsOf, sumDeaHours } from "../dea-structure/dea-structure-editor";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { RealtimeService } from "../../../core/realtime/realtime.service";
import { ReferentialCompareDrawerComponent } from "../referential-compare-drawer/referential-compare-drawer.component";
import { ReferentialVersionDrawerComponent } from "../referential-version-drawer/referential-version-drawer.component";

import { CompetenciesConfigurationComponent } from "../../administration/competencies-configuration/competencies-configuration.component";

type DetailTab = "overview" | "skills" | "hours" | "stages" | "certification";

@Component({
  selector: "app-referential-detail",
  imports: [
    RouterLink,
    FormsModule,
    TranslatePipe,
    ReferentialCompareDrawerComponent,
    ReferentialVersionDrawerComponent,
    DeaStructureComponent,
    CompetenciesConfigurationComponent,
  ],
  templateUrl: "./referential-detail.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReferentialDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly accessPolicy = inject(AccessPolicyService);
  readonly canManage = computed(() => this.accessPolicy.can("administration.manage"));
  readonly canManageDea = computed(() => this.accessPolicy.can("referentials.manage"));
  readonly canPublish = computed(() => this.accessPolicy.can("referentials.publish"));
  readonly canManageCertification = computed(() => this.accessPolicy.can("certification.manage"));
  private readonly certificationApi = inject(CertificationApiService);
  readonly certificationSchemes = signal<CertificationScheme[]>([]);
  readonly selectedCertificationId = signal("");
  readonly certificationBusy = signal(false);
  readonly certificationError = signal("");
  readonly selectedCertificationScheme = computed(() => this.certificationSchemes().find(x => x.id === this.selectedCertificationId()) ?? null);
  newSchemeCode = "";
  newSchemeName = "";
  newUnitCode = "";
  newUnitTitle = "";
  newStepCode = "";
  newStepTitle = "";
  newStepKind = "Practical";
  newStepUnitId = "";
  newStepDuration = 60;
  effectiveFrom = "";
  effectiveTo = "";

  private async refreshCertificationSchemes(): Promise<void> {
    const versionId = this.referential()?.apiId;
    if (!versionId) return;
    try {
      const rows = await firstValueFrom(this.certificationApi.getSchemes(versionId));
      if (this.referential()?.apiId !== versionId) return;
      this.certificationSchemes.set(rows ?? []);
      if (!rows?.some(x => x.id === this.selectedCertificationId()))
        this.selectedCertificationId.set(rows?.[0]?.id ?? "");
    } catch {
      this.certificationError.set("load");
    }
  }

  private async performCertificationMutation(action: () => Promise<unknown>): Promise<void> {
    if (!this.canManageCertification() || this.certificationBusy()) return;
    this.certificationBusy.set(true);
    this.certificationError.set("");
    try {
      await action();
      await this.refreshCertificationSchemes();
      await this.store.reload();
    } catch (error: unknown) {
      const payload = (error as { error?: { code?: string; errorCode?: string } })?.error;
      this.certificationError.set(payload?.code ?? payload?.errorCode ?? "request");
    } finally {
      this.certificationBusy.set(false);
    }
  }

  async createCertificationScheme(): Promise<void> {
    const versionId = this.referential()?.apiId;
    if (!versionId || !this.newSchemeCode.trim() || !this.newSchemeName.trim()) return;
    await this.performCertificationMutation(async () => {
      const result = await firstValueFrom(this.certificationApi.createScheme({
        referentialVersionId: versionId, code: this.newSchemeCode.trim(), name: this.newSchemeName.trim(),
      }));
      this.selectedCertificationId.set(result.id);
      this.newSchemeCode = "";
      this.newSchemeName = "";
    });
  }

  async addCertificationUnit(): Promise<void> {
    const scheme = this.selectedCertificationScheme();
    if (!scheme || !this.newUnitCode.trim() || !this.newUnitTitle.trim()) return;
    await this.performCertificationMutation(async () => {
      await firstValueFrom(this.certificationApi.addSchemeUnit(scheme.id, {
        code: this.newUnitCode.trim(), title: this.newUnitTitle.trim(), sortOrder: scheme.units.length + 1,
      }));
      this.newUnitCode = "";
      this.newUnitTitle = "";
    });
  }

  async addCertificationStep(): Promise<void> {
    const scheme = this.selectedCertificationScheme();
    if (!scheme || !this.newStepCode.trim() || !this.newStepTitle.trim() || this.newStepDuration <= 0) return;
    await this.performCertificationMutation(async () => {
      await firstValueFrom(this.certificationApi.addSchemeStep(scheme.id, {
        code: this.newStepCode.trim(), title: this.newStepTitle.trim(), kind: this.newStepKind,
        unitId: this.newStepUnitId || null, durationMinutes: this.newStepDuration,
        sortOrder: scheme.steps.length + 1,
      }));
      this.newStepCode = "";
      this.newStepTitle = "";
    });
  }

  async publishCertificationScheme(): Promise<void> {
    const scheme = this.selectedCertificationScheme();
    if (!scheme || !this.effectiveFrom || !scheme.units.length || !scheme.steps.length) return;
    await this.performCertificationMutation(async () => {
      await firstValueFrom(this.certificationApi.publishScheme(scheme.id, {
        effectiveFrom: this.effectiveFrom, effectiveTo: this.effectiveTo || null,
      }));
    });
  }

  readonly publishing = signal(false);
  private readonly programStore = inject(ProgramApiStoreService);
  readonly store = inject(ReferentialApiStoreService);
  private readonly routeParams = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  readonly referentialId = computed(() => this.routeParams().get("id") ?? "");
  readonly activeTab = signal<DetailTab>("overview");
  readonly compareOpen = signal(false);
  readonly versionDrawerOpen = signal(false);
  readonly compareWithId = signal("");

  private readonly deaApi = inject(DeaStructureApiService);
  // The programs endpoint may return 403 to referentials.view-only users.
  // Use the family code from the permitted referential payload first.
  readonly isDea = computed(() =>
    (this.referential()?.familyCode || this.program()?.familyCode || "").toUpperCase() === "EMERGENCY_MEDICAL"
  );
  readonly deaDocument = signal<DeaStructureDocument | null>(null);
  readonly deaUpdatedAt = signal<string | null>(null);
  readonly deaBusy = signal(false);
  readonly deaState = signal<"idle" | "loading" | "empty" | "ready" | "error">("idle");
  readonly deaErrorKey = signal("");
  readonly deaSuccessKey = signal("");
  readonly deaEditing = signal(false);
  readonly deaRemoteChange = signal(false);
  readonly deaReadyToPublish = computed(() => this.deaState() === "ready" && !this.deaBusy()
    && !this.deaEditing() && !this.deaRemoteChange() && isDeaComplete(this.deaDocument()));
  private readonly deaSession = inject(SessionService);
  private readonly deaWorkspace = inject(WorkspaceContextService);
  private readonly deaRealtime = inject(RealtimeService);
  private readonly deaScope = computed(() => {
    const session = this.deaSession.session();
    const current = this.referential();
    if (!session?.userId || !session.organizationId || !current?.apiId || !this.isDea()
        || !this.deaSession.hasValidToken() || !this.accessPolicy.can("referentials.view")) return "";
    return JSON.stringify([session.userId, session.organizationId, this.deaWorkspace.selection(), current.apiId,
      current.status, this.canManageDea()]);
  });
  private deaRequestId = 0;
  private deaLoadedKey = "";
  private deaDestroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.deaDestroyed = true; ++this.deaRequestId; });
    effect(() => {
      const key = this.deaScope();
      untracked(() => {
        if (key === this.deaLoadedKey) return;
        this.deaLoadedKey = key;
        ++this.deaRequestId;
        this.deaDocument.set(null);
        this.deaUpdatedAt.set(null);
        this.deaErrorKey.set("");
        this.deaSuccessKey.set("");
        this.deaState.set("idle");
        this.deaBusy.set(false);
        this.deaEditing.set(false);
        this.deaRemoteChange.set(false);
        if (key) {
          if (this.activeTab() !== "overview" && this.activeTab() !== "certification") this.activeTab.set("overview");
          void this.loadDeaStructure();
        }
      });
    });
    effect(() => {
      const event = this.deaRealtime.lastEvent();
      if (event?.typeKey !== "pedagora.catalog.referential-version.dea-structure-changed.v1") return;
      untracked(() => {
        if (!this.deaScope() || this.deaDestroyed) return;
        // Never discard an unsaved form in response to a remote event.
        if (this.deaEditing() || this.deaBusy()) this.deaRemoteChange.set(true);
        else void this.loadDeaStructure();
      });
    });
  }

  onDeaEditingChange(editing: boolean): void {
    this.deaEditing.set(editing);
    if (!editing && this.deaRemoteChange() && !this.deaBusy()) void this.loadDeaStructure();
  }

  private isCurrentDeaRequest(requestId: number, scope: string, versionId: string): boolean {
    return !this.deaDestroyed && requestId === this.deaRequestId && scope === this.deaScope()
      && this.referential()?.apiId === versionId;
  }

  async loadDeaStructure(): Promise<void> {
    const versionId = this.referential()?.apiId;
    const scope = this.deaScope();
    if (!versionId || !scope || this.deaDestroyed || this.deaBusy() || this.deaEditing()) return;
    const requestId = ++this.deaRequestId;
    this.deaRemoteChange.set(false);
    this.deaBusy.set(true);
    this.deaState.set("loading");
    this.deaErrorKey.set("");
    this.deaSuccessKey.set("");
    try {
      const result = await this.deaApi.get(versionId);
      if (!this.isCurrentDeaRequest(requestId, scope, versionId)) return;
      if (result.referentialVersionId?.toLowerCase() !== versionId.toLowerCase() || !isDeaDocumentShape(result.content) || !result.updatedAtUtc)
        throw new Error("Invalid DEA structure response");
      this.deaDocument.set(result.content);
      this.deaUpdatedAt.set(result.updatedAtUtc);
      this.deaState.set("ready");
    } catch (error: unknown) {
      if (!this.isCurrentDeaRequest(requestId, scope, versionId)) return;
      const status = (error as { status?: number; original?: { status?: number } })?.status
        ?? (error as { original?: { status?: number } })?.original?.status;
      if (status === 404) {
        // The version exists, but its DEA document has not yet been initialized.
        this.deaDocument.set(null);
        this.deaUpdatedAt.set(null);
        this.deaState.set("empty");
      } else {
        this.deaState.set("error");
        this.deaErrorKey.set("qa41b4.errors.load");
      }
    } finally {
      if (this.isCurrentDeaRequest(requestId, scope, versionId)) {
        this.deaBusy.set(false);
        // An event received during GET means the snapshot may be stale. Let the
        // user refresh explicitly rather than entering an unbounded reload loop.
      }
    }
  }

  /** Empty sections are an authoring scaffold, not regulatory DEA content. */
  async initializeDeaStructure(): Promise<void> {
    if (this.deaState() !== "empty") return;
    await this.saveDeaStructure({
      blocks: [], competencies: [], modules: [], stages: [], assessmentByBlock: [],
      totalHours: 801, instituteHours: 556, internshipHours: 245, pedagogicalFollowupHours: 3,
    });
  }

  async saveDeaStructure(document: DeaStructureDocument): Promise<void> {
    const current = this.referential();
    const scope = this.deaScope();
    if (!current?.apiId || !scope || scope !== this.deaLoadedKey || this.deaDestroyed || !this.isDea() || current.status !== "draft" || !this.canManageDea() || this.deaBusy()) return;
    const versionId = current.apiId;
    const expectedUpdatedAt = this.deaUpdatedAt();
    if (this.deaState() !== "ready" && this.deaState() !== "empty") return;
    if (this.deaState() === "ready" && !expectedUpdatedAt) {
      this.deaErrorKey.set("deaEditor.errors.stale");
      return;
    }
    const requestId = ++this.deaRequestId;
    this.deaBusy.set(true);
    this.deaErrorKey.set("");
    this.deaSuccessKey.set("");
    try {
      const result = await this.deaApi.save(versionId, document, expectedUpdatedAt);
      if (!this.isCurrentDeaRequest(requestId, scope, versionId)) return;
      if (result.referentialVersionId?.toLowerCase() !== versionId.toLowerCase() || !isDeaDocumentShape(result.content) || !result.updatedAtUtc)
        throw new Error("Invalid DEA structure response");
      this.deaDocument.set(result.content);
      this.deaUpdatedAt.set(result.updatedAtUtc);
      this.deaState.set("ready");
      this.deaEditing.set(false);
      this.deaSuccessKey.set("qa41c3.saveSuccess");
    } catch (error: unknown) {
      if (this.isCurrentDeaRequest(requestId, scope, versionId)) {
        const errorCode = apiErrorCode(error);
        const status = (error as {status?: number; original?: {status?: number}})?.status
          ?? (error as {original?: {status?: number}})?.original?.status;
        this.deaErrorKey.set(
          errorCode === "DEA_STRUCTURE_CHANGED" || errorCode === "REFERENTIAL_VERSION_NOT_DRAFT" || errorCode === "COMMON_CONCURRENCY_CONFLICT" || status === 412
            ? "deaEditor.errors.stale"
            : errorCode === "DEA_STRUCTURE_COMPETENCY_REFERENCE_INVALID"
            ? "qa41b4.errors.invalidCompetencyReference"
            : errorCode === "DEA_STRUCTURE_MODULE_CODE_DUPLICATE"
              ? "qa41b4.errors.duplicateModuleCode"
              : errorCode === "DEA_STRUCTURE_MODULE_HOURS_REQUIRED"
            ? "qa41b4.errors.moduleHoursRequired"
            : errorCode === "DEA_STRUCTURE_HOURS_INVALID"
              ? "qa41b4.errors.invalidHours"
              : errorCode === "DEA_STRUCTURE_INVALID"
                ? "qa41b4.errors.invalidStructure"
                : "qa41b4.errors.save",
        );
        // An unsuccessful initialization remains empty and retryable.
        if (this.deaState() !== "empty") this.deaState.set("ready");
      }
    } finally {
      if (this.isCurrentDeaRequest(requestId, scope, versionId)) this.deaBusy.set(false);
    }
  }


  readonly referential = computed(
    () =>
      this.store
        .items()
        .find(
          (item) =>
            item.id === this.referentialId() || item.apiId === this.referentialId(),
        ) ?? null,
  );
  readonly program = computed(
    () =>
      this.programStore
        .programs()
        .find((item) => item.id === this.referential()?.programId) ?? null,
  );
  readonly comparisonCandidates = computed(() =>
    this.store
      .items()
      .filter(
        (item) =>
          item.programId === this.referential()?.programId &&
          item.id !== this.referential()?.id,
      ),
  );
  readonly compareWith = computed(
    () =>
      this.comparisonCandidates().find(
        (item) => item.id === this.compareWithId(),
      ) ?? null,
  );
  readonly linkedCohorts = computed(
    () => this.referential()?.linkedCohorts ?? [],
  );
  readonly subCompetencyCount = computed(
    () =>
      this.referential()?.competencies.reduce(
        (sum, item) => sum + item.subCompetencies.length,
        0,
      ) ?? 0,
  );
  readonly internshipHours = computed(
    () => this.isDea() ? (this.deaState() === "ready" ? sumDeaHours(this.deaDocument(), "stages") : null)
      : (this.referential()?.stageRequirements.reduce((sum, item) => sum + item.hours, 0) ?? 0),
  );
  readonly deaCompetencyCount = computed(() => this.deaState() === "ready" ? rowsOf(this.deaDocument(), "competencies").length : null);
  readonly deaBlockCount = computed(() => this.deaState() === "ready" ? rowsOf(this.deaDocument(), "blocks").length : null);

  async publishDraft(): Promise<void> {
    const item = this.referential();
    if (!item || item.status !== "draft" || !this.canPublish() || this.publishing() || (this.isDea() && !this.deaReadyToPublish())) return;
    this.publishing.set(true);
    try {
      await this.store.publish(item.apiId);
    } finally {
      this.publishing.set(false);
    }
  }

  selectTab(tab: DetailTab): void {
    this.activeTab.set(tab);
    if (tab === "certification") void this.refreshCertificationSchemes();
  }
  async saveVersion(value: ReferentialVersionFormValue): Promise<void> {
    if (!this.canManageDea()) return;
    const saved = await this.store.createVersion(value);
    if (saved) this.versionDrawerOpen.set(false);
  }
  setComparison(event: Event): void {
    this.compareWithId.set((event.target as HTMLSelectElement).value);
  }
  openCompare(): void {
    const candidate = this.compareWith();
    if (!candidate) return;
    this.compareWithId.set(candidate.id);
    this.compareOpen.set(true);
  }

  statusClass(status: ReferentialStatus): string {
    return status === "active"
      ? "bg-[#e6f7ec] text-[#1b8f4d]"
      : status === "draft"
        ? "bg-[#fff1d2] text-[#8b6100]"
        : "bg-[#eef1f5] text-[#667085]";
  }
  volumeIcon(category: VolumeCategory): string {
    return category === "classroom"
      ? "ph-chalkboard-teacher"
      : category === "driving"
        ? "ph-car"
        : category === "internship"
          ? "ph-briefcase"
          : category === "assessment"
            ? "ph-exam"
            : "ph-clock";
  }
}
