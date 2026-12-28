import { UpgradeNavigationService } from "../../billing/upgrade-navigation.service";
import billingCopy from "../../billing/billing.json";
import {
  ChangeDetectionStrategy,
  ElementRef,
  viewChild,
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
import { ConfirmationService } from "../../../core/confirmation/confirmation.service";
import type { CertificationScheme, CertificationUnit, CertificationStep } from "../../../core/certification/certification.models";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { AccessPolicyService } from "../../../core/access/access-policy.service";
import { ReferentialApiStoreService } from "../../../core/api-data/referential-api-store.service";
import { ProgramApiStoreService } from "../../../core/api-data/program-api-store.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { TranslateService } from "../../../core/i18n/translate.service";
import { placementHoursSummary } from "../../../core/models/placement-hours-summary";
import { draftModuleDifference, knownPlacementHours, usesRoadBlocks } from "../../../core/models/referential-presentation";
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

import { ReferentialLibraryComponent } from "../referential-library/referential-library.component";
import { ReferentialRequirementsComponent } from "../referential-requirements/referential-requirements.component";
import { ReferentialModulesComponent } from "../referential-modules/referential-modules.component";
import { RegulatoryIdentityComponent } from "../regulatory-identity/regulatory-identity.component";

import { detailTabsFor, publicationBlockerTab, type DetailTab } from "./referential-detail-navigation";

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
    RegulatoryIdentityComponent,
    ReferentialModulesComponent,
    ReferentialRequirementsComponent,
    ReferentialLibraryComponent,
  ],
  templateUrl: "./referential-detail.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReferentialDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly accessPolicy = inject(AccessPolicyService);
  readonly canManage = computed(() => this.accessPolicy.can("administration.manage"));
  readonly canManageTopics = computed(() => this.accessPolicy.can("sheets.manage"));
  readonly canManageDea = computed(() => this.accessPolicy.can("referentials.manage"));
  readonly canPublish = computed(() => this.accessPolicy.can("referentials.publish"));
  readonly canManageCertification = computed(() => this.accessPolicy.can("certification.manage"));
  private readonly certificationApi = inject(CertificationApiService);
  readonly certificationSchemes = signal<CertificationScheme[]>([]);
  readonly selectedCertificationId = signal("");
  readonly certificationBusy = signal(false);
  readonly certificationLoading = signal(false);
  private certificationRequest = 0;
  private readonly upgradeNavigation = inject(UpgradeNavigationService);
  readonly certificationError = signal("");
  readonly certificationTraceId = signal("");

  certificationErrorMessage(): string {
    const code = this.certificationError();
    if (!code) return "";
    if (code === "BILLING_UPGRADE_REQUIRED") return billingCopy[this.translate.locale()].certContact;
    if (code === "load" || code === "request") return this.translate.instant("certification.schemeSetup.errorDetails." + code);
    for (const prefix of ["errors.", "apiErrors."]) {
      const key = prefix + code;
      const message = this.translate.instant(key);
      if (message !== key && message.trim()) return message;
    }
    return this.translate.instant("certification.schemeSetup.errorDetails.request");
  }

  private recordCertificationError(error: unknown): void {
    const info = error as { status?: number; traceId?: string; original?: { status?: number; error?: { traceId?: string } } } | null;
    const status = info?.status ?? info?.original?.status;
    let code = apiErrorCode(error);
    if (!code || code === "UNEXPECTED_ERROR" || code === "COMMON_UNEXPECTED_ERROR") {
      code = status === 0 ? "NETWORK_UNAVAILABLE" : status === 401 ? "AUTH_UNAUTHORIZED"
        : status === 403 ? "AUTH_FORBIDDEN" : status === 404 ? "CERTIFICATION_SCHEME_NOT_FOUND"
        : status === 409 || status === 412 ? "COMMON_CONCURRENCY_CONFLICT"
        : status === 400 || status === 422 ? "COMMON_VALIDATION_FAILED" : "UNEXPECTED_ERROR";
    }
    const trace = info?.traceId ?? info?.original?.error?.traceId;
    this.certificationTraceId.set(typeof trace === "string" && trace.length <= 200 ? trace : "");
    this.certificationError.set(code);
  }
  readonly selectedCertificationScheme = computed(() => this.certificationSchemes().find(x => x.id === this.selectedCertificationId()) ?? null);
  private readonly confirmation = inject(ConfirmationService);
  private readonly translate = inject(TranslateService);
  editingUnitId = "";
  editingStepId = "";
  editingUnitOrder = 0;
  editingStepOrder = 0;
  editingUnitVersion = 0;
  editingStepVersion = 0;
  readonly certificationDuration = computed(() => this.schemeDuration(this.selectedCertificationScheme()));
  schemeDuration(scheme: CertificationScheme | null): number { return scheme?.steps.reduce((sum, step) => sum + step.durationMinutes, 0) ?? 0; }
  readonly certDialog = viewChild<ElementRef<HTMLDialogElement>>("certDialog");
  readonly certEditor = signal<"scheme" | "unit" | "step" | "">("");
  schemeEditorMode: "create" | "edit" | "duplicate" = "create";
  editingSchemeId = "";
  editingSchemeVersion = 0;
  readonly certMenuId = signal("");
  readonly certLifecyclePending = signal(false);
  readonly certRemoteChange = signal(false);
  canShowSchemeActions(scheme: CertificationScheme): boolean {
    return this.canManageCertification() && (this.referential()?.status === "draft" ||
      (this.referential()?.status === "active" && scheme.status.toLowerCase() === "published"));
  }
  toggleSchemeMenu(id: string): void {
    this.certMenuId.update(value => value === id ? "" : id);
  }
  openSchemeAction(mode: "edit" | "duplicate", scheme: CertificationScheme): void {
    if (this.referential()?.status !== "draft" || !this.canManageCertification() ||
        this.certificationBusy() || this.certificationLoading() || this.certLifecyclePending() || !scheme.version ||
        (mode === "edit" && scheme.status.toLowerCase() !== "draft")) return;
    this.selectCertification(scheme.id);
    this.openCertEditor("scheme");
    this.schemeEditorMode = mode;
    this.editingSchemeId = scheme.id;
    this.editingSchemeVersion = scheme.version;
    this.newSchemeCode = mode === "edit" ? scheme.code : "";
    this.newSchemeName = scheme.name;
  }
  async changeSchemeLifecycle(action: "delete" | "archive", scheme: CertificationScheme): Promise<void> {
    const parent = this.referential();
    const state = scheme.status.toLowerCase();
    if (!parent?.apiId || !scheme.version || !this.canManageCertification() ||
        this.certificationBusy() || this.certificationLoading() || this.certLifecyclePending() ||
        (action === "delete" ? parent.status !== "draft" || state !== "draft" :
          !["draft", "active"].includes(parent.status) || state !== "published")) return;
    this.certMenuId.set("");
    this.certLifecyclePending.set(true);
    const versionId = parent.apiId;
    const scope = this.certScope();
    const version = scheme.version;
    try {
      const accepted = await this.confirmation.ask({
        message: this.translate.instant(action === "delete" ? "certification.schemeSetup.confirmDeleteScheme" : "certification.schemeSetup.confirmArchiveScheme"),
        titleKey: action === "delete" ? "certification.schemeSetup.deleteScheme" : "certification.schemeSetup.archiveScheme",
        confirmKey: action === "delete" ? "certification.schemeSetup.confirmDeleteAction" : "certification.schemeSetup.archiveScheme",
        subject: scheme.name,
        detail: this.translate.instant("certification.schemeSetup.schemeContentCount", { units: scheme.units.length, steps: scheme.steps.length }),
        tone: action === "delete" ? "danger" : "warning",
      });
      if (!accepted || this.certScope() !== scope || this.referential()?.apiId !== versionId ||
          !this.certificationSchemes().some(x => x.id === scheme.id && x.version === version)) return;
      await this.performCertificationMutation(async () => {
        if (action === "delete") await firstValueFrom(this.certificationApi.deleteScheme(scheme.id, version));
        else await firstValueFrom(this.certificationApi.archiveScheme(scheme.id, version));
      }, action === "archive");
    } finally { this.certLifecyclePending.set(false); }
  }
  readonly certSubmitted = signal(false);
  readonly certPublishSubmitted = signal(false);
  readonly certKinds = ["Practical", "TechnicalInterview", "ProfessionalQuestionnaire", "Presentation", "ProductionQuestioning", "FinalInterview", "Other"];
  openCertEditor(kind: "scheme" | "unit" | "step", item?: CertificationUnit | CertificationStep): void {
    if (this.certificationBusy() || this.certificationLoading() || this.certLifecyclePending() || this.referential()?.status !== "draft" || !this.canManageCertification()) return;
    if (kind !== "scheme" && this.selectedCertificationScheme()?.status.toLowerCase() !== "draft") return;
    this.cancelUnitEdit(); this.cancelStepEdit();
    this.newSchemeCode = ""; this.newSchemeName = "";
    this.schemeEditorMode = "create"; this.editingSchemeId = ""; this.editingSchemeVersion = 0; this.certMenuId.set("");
    this.certificationError.set(""); this.certificationTraceId.set(""); this.certSubmitted.set(false);
    if (kind === "unit" && item) this.editUnit(item);
    if (kind === "step" && item && "kind" in item) this.editStep(item);
    this.certEditor.set(kind);
    const dialog = this.certDialog()?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => { if (dialog.open) dialog.querySelector<HTMLInputElement>("input")?.focus(); });
    }
  }
  closeCertEditor(): void {
    this.certDialog()?.nativeElement.close();
    this.certEditor.set(""); this.certSubmitted.set(false);
  }
  cancelCertEditor(event?: Event): void {
    event?.preventDefault();
    if (this.certificationBusy()) return;
    this.closeCertEditor(); this.cancelUnitEdit(); this.cancelStepEdit(); this.certificationError.set(""); this.certificationTraceId.set("");
  }
  certFieldError(field: string): string {
    const scheme = this.selectedCertificationScheme();
    const key = (v: string) => v.trim().toUpperCase();
    const required = (v: string, max: number) => !v.trim() ? "required" : v.trim().length > max ? "length" : "";
    switch (field) {
      case "schemeCode": return required(this.newSchemeCode, 80) || (this.certificationSchemes().some(x => (this.schemeEditorMode !== "edit" || x.id !== this.editingSchemeId) && key(x.code) === key(this.newSchemeCode)) ? "duplicate" : "");
      case "schemeName": return required(this.newSchemeName, 240);
      case "unitCode": return required(this.newUnitCode, 80) || (scheme?.units.some(x => x.id !== this.editingUnitId && key(x.code) === key(this.newUnitCode)) ? "duplicate" : "");
      case "unitTitle": return required(this.newUnitTitle, 300);
      case "stepCode": return required(this.newStepCode, 100) || (scheme?.steps.some(x => x.id !== this.editingStepId && key(x.code) === key(this.newStepCode)) ? "duplicate" : "");
      case "stepTitle": return required(this.newStepTitle, 300);
      case "stepDuration": return !Number.isInteger(this.newStepDuration) || this.newStepDuration <= 0 || this.newStepDuration > 10080 ? "durationInvalid" : "";
      case "stepKind": return this.certKinds.includes(this.newStepKind) ? "" : "invalid";
      case "stepUnit": return this.newStepUnitId && !scheme?.units.some(x => x.id === this.newStepUnitId) ? "invalid" : "";
      case "effectiveFrom": return !this.effectiveFrom ? "required" : "";
      case "effectiveTo": return this.effectiveTo && this.effectiveFrom && this.effectiveTo < this.effectiveFrom ? "dateRange" : "";
      default: return "";
    }
  }
  certVisibleError(field: string): string {
    return (field.startsWith("effective") ? this.certPublishSubmitted() : this.certSubmitted()) ? this.certFieldError(field) : "";
  }
  certStatusKey(status: string): string {
    const value = status.toLowerCase();
    return ["draft", "published", "archived"].includes(value) ? "certification.schemeSetup.status." + value : status;
  }
  selectCertification(id: string): void {
    this.closeCertEditor(); this.certPublishSubmitted.set(false); this.certMenuId.set("");
    this.certificationError.set(""); this.certificationTraceId.set("");
    this.selectedCertificationId.set(id);
    this.cancelUnitEdit(); this.cancelStepEdit();
    this.effectiveFrom = ""; this.effectiveTo = "";
  }
  editUnit(unit: CertificationUnit): void {
    this.editingUnitId = unit.id; this.editingUnitOrder = unit.sortOrder; this.editingUnitVersion = this.selectedCertificationScheme()?.version ?? 0;
    this.newUnitCode = unit.code; this.newUnitTitle = unit.title;
  }
  editStep(step: CertificationStep): void {
    this.editingStepId = step.id; this.editingStepOrder = step.sortOrder; this.editingStepVersion = this.selectedCertificationScheme()?.version ?? 0;
    this.newStepCode = step.code; this.newStepTitle = step.title; this.newStepKind = step.kind;
    this.newStepUnitId = step.unitId ?? ""; this.newStepDuration = step.durationMinutes;
  }
  cancelUnitEdit(): void { this.editingUnitId = ""; this.newUnitCode = ""; this.newUnitTitle = ""; }
  cancelStepEdit(): void { this.editingStepId = ""; this.newStepCode = ""; this.newStepTitle = ""; this.newStepUnitId = ""; this.newStepKind = "Practical"; this.newStepDuration = 60; }
  async removeCertificationItem(kind: "unit" | "step", id: string, title: string): Promise<void> {
    const scheme = this.selectedCertificationScheme();
    if (!scheme || scheme.status.toLowerCase() !== "draft" || !scheme.version || !this.canManageCertification() || this.certificationBusy()) return;
    if (kind === "unit" && scheme.steps.some(x => x.unitId === id)) { this.certificationError.set("CERTIFICATION_UNIT_IN_USE"); return; }
    if (!await this.confirmation.ask({ message: this.translate.instant("certification.schemeSetup.confirmRemove"), subject: title, tone: "danger" })) return;
    if (this.selectedCertificationScheme()?.id !== scheme.id) return;
    await this.performCertificationMutation(async () => {
      await firstValueFrom(kind === "unit" ? this.certificationApi.removeSchemeUnit(scheme.id, id, scheme.version!) : this.certificationApi.removeSchemeStep(scheme.id, id, scheme.version!));
      this.cancelUnitEdit(); this.cancelStepEdit();
    });
  }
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

  async reloadCertificationView(): Promise<void> {
    if (this.certificationBusy() || this.certificationLoading() || this.certLifecyclePending() || this.certEditor()) return;
    await this.refreshCertificationSchemes();
    await this.store.reload();
  }

  private async refreshCertificationSchemes(): Promise<void> {
    const versionId = this.referential()?.apiId;
    if (!versionId) return;
    const request = ++this.certificationRequest;
    const scope = this.certScope();
    const isCurrent = () => !this.deaDestroyed && request === this.certificationRequest && this.certScope() === scope && this.referential()?.apiId === versionId;
    this.certRemoteChange.set(false);
    this.certificationLoading.set(true);
    this.certificationError.set(""); this.certificationTraceId.set("");
    try {
      const rows = await firstValueFrom(this.certificationApi.getSchemes(versionId));
      if (!isCurrent()) return;
      this.certificationSchemes.set(rows ?? []);
      if (!rows?.some(x => x.id === this.selectedCertificationId()))
        this.selectCertification(rows?.[0]?.id ?? "");
    } catch (error: unknown) {
      if (isCurrent()) {
        this.certificationSchemes.set([]); this.selectCertification("");
        this.recordCertificationError(error);
      }
    } finally { if (isCurrent()) this.certificationLoading.set(false); }
  }

  private async performCertificationMutation(action: () => Promise<unknown>, allowActiveArchive = false): Promise<void> {
    const status = this.referential()?.status;
    if ((status !== "draft" && !(allowActiveArchive && status === "active")) || !this.canManageCertification() || this.certificationBusy() || this.certificationLoading()) return;
    this.certificationBusy.set(true);
    this.certificationError.set(""); this.certificationTraceId.set("");
    const scope = this.certScope();
    const isCurrent = () => !this.deaDestroyed && this.certScope() === scope;
    try {
      await action();
      if (!isCurrent()) return;
      await this.refreshCertificationSchemes();
      if (isCurrent()) await this.store.reload();
    } catch (error: unknown) {
      if (!isCurrent()) return;
      const result = await this.upgradeNavigation.handle("certification", apiErrorCode(error), isCurrent);
      if (result === "opened" || result === "changed" || !isCurrent()) return;
      this.recordCertificationError(error);
    } finally {
      this.certificationBusy.set(false);
    }
  }

  async createCertificationScheme(): Promise<void> {
    const versionId = this.referential()?.apiId;
    const scope = this.certScope();
    this.certSubmitted.set(true); this.certificationError.set(""); this.certificationTraceId.set("");
    if (!versionId || ["schemeCode", "schemeName"].some(x => this.certFieldError(x))) return;
    await this.performCertificationMutation(async () => {
      const identity = { code: this.newSchemeCode.trim(), name: this.newSchemeName.trim() };
      const request = { ...identity, expectedVersion: this.editingSchemeVersion };
      const result = await firstValueFrom(this.schemeEditorMode === "edit"
        ? this.certificationApi.updateScheme(this.editingSchemeId, request)
        : this.schemeEditorMode === "duplicate"
          ? this.certificationApi.duplicateScheme(this.editingSchemeId, request)
          : this.certificationApi.createScheme({ referentialVersionId: versionId, ...identity }));
      if (this.certScope() !== scope || this.deaDestroyed) return;
      this.selectCertification(result.id);
      this.newSchemeCode = "";
      this.newSchemeName = "";
    });
  }

  async addCertificationUnit(): Promise<void> {
    const scheme = this.selectedCertificationScheme();
    this.certSubmitted.set(true); this.certificationError.set(""); this.certificationTraceId.set("");
    if (!scheme || scheme.status.toLowerCase() !== "draft" || ["unitCode", "unitTitle"].some(x => this.certFieldError(x))) return;
    await this.performCertificationMutation(async () => {
      const body = { code: this.newUnitCode.trim(), title: this.newUnitTitle.trim(), sortOrder: this.editingUnitId ? this.editingUnitOrder : Math.max(0, ...scheme.units.map(x => x.sortOrder)) + 1 };
      await firstValueFrom(this.editingUnitId ? this.certificationApi.updateSchemeUnit(scheme.id, this.editingUnitId, { ...body, expectedVersion: this.editingUnitVersion }) : this.certificationApi.addSchemeUnit(scheme.id, body));
      this.closeCertEditor(); this.cancelUnitEdit();
    });
  }

  async addCertificationStep(): Promise<void> {
    const scheme = this.selectedCertificationScheme();
    this.certSubmitted.set(true); this.certificationError.set(""); this.certificationTraceId.set("");
    if (!scheme || scheme.status.toLowerCase() !== "draft" || ["stepCode", "stepTitle", "stepKind", "stepUnit", "stepDuration"].some(x => this.certFieldError(x))) return;
    await this.performCertificationMutation(async () => {
      const body = {
        code: this.newStepCode.trim(), title: this.newStepTitle.trim(), kind: this.newStepKind,
        unitId: this.newStepUnitId || null, durationMinutes: this.newStepDuration,
        sortOrder: this.editingStepId ? this.editingStepOrder : Math.max(0, ...scheme.steps.map(x => x.sortOrder)) + 1,
      };
      await firstValueFrom(this.editingStepId ? this.certificationApi.updateSchemeStep(scheme.id, this.editingStepId, { ...body, expectedVersion: this.editingStepVersion }) : this.certificationApi.addSchemeStep(scheme.id, body));
      this.closeCertEditor(); this.cancelStepEdit();
    });
  }

  async publishCertificationScheme(): Promise<void> {
    const scheme = this.selectedCertificationScheme();
    this.certPublishSubmitted.set(true); this.certificationError.set(""); this.certificationTraceId.set("");
    if (!scheme || scheme.status.toLowerCase() !== "draft" || ["effectiveFrom", "effectiveTo"].some(x => this.certFieldError(x))) return;
    if (!scheme.units.length || !scheme.steps.length) { this.certificationError.set("CERTIFICATION_SCHEME_INCOMPLETE"); return; }
    const effectiveFrom = this.effectiveFrom, effectiveTo = this.effectiveTo || null;
    if (!await this.confirmation.ask({ message: this.translate.instant("certification.schemeSetup.confirmPublish"), subject: scheme.name, tone: "warning" })) return;
    if (this.selectedCertificationId() !== scheme.id || this.selectedCertificationScheme()?.version !== scheme.version) return;
    await this.performCertificationMutation(async () => {
      await firstValueFrom(this.certificationApi.publishScheme(scheme.id, {
        effectiveFrom, effectiveTo,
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
  readonly detailTabs = computed(() => detailTabsFor(this.isDea()));
  blockerTab(code: string): DetailTab | null { return publicationBlockerTab(code, this.isDea()); }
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
  private readonly certScope = computed(() => {
    const user = this.deaSession.session();
    return JSON.stringify([user?.userId, user?.organizationId, this.deaWorkspace.selection(), this.referentialId()]);
  });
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
    effect(() => {
      this.certScope();
      untracked(() => {
        this.activeTab.set("overview");
        this.compareOpen.set(false);
        this.versionDrawerOpen.set(false);
        this.compareWithId.set("");
        ++this.certificationRequest; this.certificationLoading.set(false);
        this.certificationSchemes.set([]);
        this.certRemoteChange.set(false);
        this.selectCertification("");
        this.certificationError.set(""); this.certificationTraceId.set("");
        this.newSchemeCode = ""; this.newSchemeName = "";
      });
    });
    inject(DestroyRef).onDestroy(() => { this.deaDestroyed = true; ++this.deaRequestId; ++this.certificationRequest; });
    effect(() => {
      const event = this.deaRealtime.lastEvent();
      if (!event || !/^pedagora\.certification\.scheme\./.test(event.typeKey)) return;
      untracked(() => {
        if (this.deaDestroyed || this.activeTab() !== "certification" || !this.referential()?.apiId) return;
        if (this.certificationBusy()) return; // the mutation already performs a post-commit reload
        if (this.certificationLoading() || this.certLifecyclePending() || this.certEditor() || this.effectiveFrom || this.effectiveTo) {
          this.certRemoteChange.set(true); // do not overwrite unsaved inputs
        } else void this.refreshCertificationSchemes();
      });
    });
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
          if (!this.detailTabs().includes(this.activeTab())) this.activeTab.set("overview");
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


  readonly scopeProgramApiIds = computed(() => this.deaWorkspace.contextProgramApiIds(
    this.programStore.programs().filter(program => program.canViewWithoutOffering === true).map(program => program.apiId),
  ));
  readonly referential = computed(
    () =>
      this.store
        .items()
        .find(
          (item) =>
            this.scopeProgramApiIds().has(item.programApiId) &&
            (item.id === this.referentialId() || item.apiId === this.referentialId()),
        ) ?? null,
  );
  readonly program = computed(
    () =>
      this.programStore
        .programs()
        .find((item) => !!item.apiId && item.apiId === this.referential()?.programApiId) ?? null,
  );
  readonly roadBlocks = computed(() => usesRoadBlocks(this.referential()?.familyCode, this.referential()?.certificationCode));
  readonly moduleDifference = computed(() => draftModuleDifference(this.referential(), this.program()));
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
    () => (this.referential()?.linkedCohorts ?? []).filter(row =>
      this.deaWorkspace.contextCohorts().some(cohort => !!row.apiId && cohort.apiId === row.apiId)),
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
      : knownPlacementHours(this.referential()?.stageRequirements ?? []),
  );
  readonly deaCompetencyCount = computed(() => this.deaState() === "ready" ? rowsOf(this.deaDocument(), "competencies").length : null);
  readonly deaBlockCount = computed(() => this.deaState() === "ready" ? rowsOf(this.deaDocument(), "blocks").length : null);

  async publishDraft(): Promise<void> {
    const item = this.referential();
    if (!item || item.status !== "draft" || !this.canPublish() || this.publishing() || this.store.loading() || this.store.loadError() || !item.publicationBlockers || item.publicationBlockers.length > 0 || (this.isDea() && !this.deaReadyToPublish())) return;
    this.publishing.set(true);
    try {
      await this.store.publish(item.apiId);
    } finally {
      this.publishing.set(false);
    }
  }

  selectTab(tab: DetailTab): void {
    if (!this.detailTabs().includes(tab)) return;
    this.activeTab.set(tab);
    if (tab === "certification") void this.refreshCertificationSchemes();
  }
  async saveVersion(value: ReferentialVersionFormValue): Promise<void> {
    const current = this.referential();
    if (!current || !this.canManageDea() || value.programId !== current.programApiId ||
        value.sourceReferentialId !== current.apiId) return;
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
  readonly stageSummary = computed(() => placementHoursSummary(this.referential()?.volumes ?? [], this.referential()?.stageRequirements ?? []));
  readonly allocatedHours = computed(() => (this.referential()?.volumes ?? []).reduce((total, row) => total + row.hours, 0));
  readonly allocationPercent = computed(() => {
    const total = this.referential()?.totalHours ?? 0;
    return total > 0 ? Math.min(100, 100 * this.allocatedHours() / total) : 0;
  });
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
