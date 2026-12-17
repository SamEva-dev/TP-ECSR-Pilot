import { Injectable, effect, inject, signal, untracked } from "@angular/core";
import { apiErrorCode } from "../errors/api-error-code";
import {
  ReferentialApiService,
  type ReferentialApiDto,
  type ReferentialVersionDetailsApiDto,
} from "../catalog/referential-api.service";
import type {
  ReferentialCertificationStep,
  ReferentialCompetency,
  ReferentialStatus,
  ReferentialVersionFormValue,
  TrainingReferential,
} from "../models/referentials.models";
import type { ProgramModule } from "../models/workspace.models";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { RealtimeService } from "../realtime/realtime.service";
import { SessionService } from "../session/session.service";

@Injectable({ providedIn: "root" })
export class ReferentialApiStoreService {
  private readonly api = inject(ReferentialApiService);
  private readonly realtime = inject(RealtimeService);
  private readonly session = inject(SessionService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly itemsSignal = signal<TrainingReferential[]>([]);

  readonly items = this.itemsSignal.asReadonly();
  readonly remoteLoaded = signal(false);
  readonly loading = signal(false);
  readonly loadError = signal(false);

  private generation = 0;
  private request = 0;
  private identity = "";
  private canRead(): boolean {
    const permissions = this.session.session()?.permissions ?? [];
    return permissions.some(p => ["referentials.view", "pedagora.referentials.view"].includes(p.toLowerCase()));
  }

  constructor() {
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      const user = this.text(this.session.session()?.userId);
      const organization = this.text(this.session.session()?.organizationId);
      const allowed = this.canRead();
      const identity = user ? `${user}:${organization}:${allowed}` : "";
      if (identity === this.identity) return;
      this.identity = identity;
      const generation = ++this.generation;
      ++this.request;
      this.itemsSignal.set([]);
      this.remoteLoaded.set(false);
      this.loadError.set(false);
      this.loading.set(false);
      if (user && allowed) void this.reload(generation);
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (
        !event ||
        !/^(pedagora\.catalog\.(referential|program|offering)|pedagora\.learning\.(competency|topic)|pedagora\.workplace\.|pedagora\.certification\.)/.test(
          event.typeKey,
        )
      )
        return;
      untracked(() => {
        if (this.session.hasValidToken() && this.canRead()) void this.reload();
      });
    });
  }

  async reload(generation = this.generation): Promise<boolean> {
    const request = ++this.request;
    if (!this.canRead()) {
      this.itemsSignal.set([]); this.loading.set(false); this.remoteLoaded.set(false); this.loadError.set(false);
      return false;
    }
    this.loading.set(true);
    try {
      const rows = await this.api.list();
      if (generation !== this.generation || request !== this.request) return false;

      const base = (Array.isArray(rows) ? rows : []).map((row) => this.map(row));
      this.itemsSignal.set(base);
      this.remoteLoaded.set(true);
      this.loadError.set(false);

      if (!base.length) return true;

      const settled = await Promise.allSettled(
        base.map(async (item) => ({ item, details: await this.api.details(item.apiId) })),
      );
      if (generation !== this.generation || request !== this.request) return false;

      const details = new Map<string, ReferentialVersionDetailsApiDto>();
      let detailFailure = false;
      for (const result of settled) {
        if (result.status === "fulfilled") details.set(result.value.item.apiId, result.value.details);
        else detailFailure = true;
      }

      this.itemsSignal.set(
        base.map((item) => {
          const detail = details.get(item.apiId);
          return detail ? this.enrich(item, detail) : item;
        }),
      );
      if (detailFailure) this.notifications.error("referentials.api.loadError", "/referentiels");
      return true;
    } catch {
      if (generation === this.generation && request === this.request) {
        // Keep the last confirmed API state when a refresh fails.
        // A temporary read failure must not erase a successfully created version.
        this.loadError.set(true);
        this.notifications.error("referentials.api.loadError", "/referentiels");
      }
      return false;
    } finally {
      if (generation === this.generation && request === this.request) this.loading.set(false);
    }
  }

  retry(): void {
    void this.reload();
  }

  async createVersion(value: ReferentialVersionFormValue): Promise<TrainingReferential | null> {
    // The version drawer sends persisted UUIDs. Do not resolve a reusable
    // external key as a source version or as a training program identity.
    const source = this.itemsSignal().find(
      (item) => item.apiId === value.sourceReferentialId && item.programApiId === value.programId,
    );
    if (!source) {
      this.notifications.error("referentials.api.saveError", "/referentiels");
      return null;
    }

    if (value.status !== "draft") {
      this.notifications.error("errors.REFERENTIAL_CLONE_DRAFT_REQUIRED", "/referentiels");
      return null;
    }
    const initialize = value.initializeEcsr === true;
    if (initialize && (source.familyCode?.toUpperCase() !== "ROAD_EDUCATION" ||
        this.text(value.code).trim().toUpperCase() !== "RNCP41862")) {
      this.notifications.error("referentials.api.saveError", "/referentiels");
      return null;
    }
    const generation = this.generation;
    try {
      const created = await this.api.createVersion(source.referentialId, {
        sourceVersionId: initialize ? null : source.apiId,
        version: this.text(value.version).trim(),
        certificationCode: initialize ? "RNCP41862" : this.text(value.code).trim() || null,
        effectiveFrom: this.text(value.effectiveFrom),
        totalHours: this.number(source.totalHours),
        sheetCount: this.number(initialize ? source.configuredSheetCount ?? source.sheetCount : source.sheetCount),
        requiredDocumentCount: this.number(source.requiredDocumentCount),
        enabledModules: Array.isArray(source.enabledModules) ? source.enabledModules : [],
        notesKey: source.notesKey,
        externalKey: null,
        publish: false,
      });

      if (generation !== this.generation) return null;
      const mapped = this.map(created);
      // The POST is committed. Preserve the response even when subsequent GET fails.
      this.itemsSignal.update((items) => [mapped, ...items.filter((item) => item.apiId !== mapped.apiId)]);
      await this.reload();
      if (generation !== this.generation) return null;
      return this.itemsSignal().find((item) => item.apiId === mapped.apiId) ?? mapped;
    } catch (error: unknown) {
      // Creation is always a draft; publication is a separate authorized operation.
      const code = apiErrorCode(error);
      if (generation !== this.generation) return null;
      const key = ["REFERENTIAL_CLONE_SOURCE_INVALID", "REFERENTIAL_CLONE_DRAFT_REQUIRED", "REFERENTIAL_CLONE_HIERARCHY_INVALID", "REFERENTIAL_REVIEW_REQUIRED"].includes(code ?? "")
        ? `errors.${code}` : "referentials.api.saveError";
      this.notifications.error(key, "/referentiels");
      return null;
    }
  }

  async publish(versionId: string): Promise<boolean> {
    const current = this.itemsSignal().find((item) => item.apiId === versionId);
    if (!current || current.status !== "draft") {
      this.notifications.error("referentials.api.publishError", "/referentiels");
      return false;
    }

    try {
      await this.api.publish(versionId);
      // Reflect the confirmed publication immediately; reload enriches the result.
      this.itemsSignal.update((items) => items.map((item) =>
        item.apiId === versionId ? { ...item, status: "active" as const } : item,
      ));
      await this.reload();
      return true;
    } catch (error: unknown) {
      const code = apiErrorCode(error);
      // Only map this known DEA validation to the DEA message. Permissions,
      // dates and unexpected failures retain their existing generic fallback.
      const key = code && (code.startsWith("REFERENTIAL_PUBLICATION_") || code === "REFERENTIAL_COMPETENCIES_REQUIRED" || code === "DEA_REFERENTIAL_STRUCTURE_INCOMPLETE")
        ? `errors.${code}`
        : "referentials.api.publishError";
      this.notifications.error(key, `/referentiels/${current.id}`);
      return false;
    }
  }

  private enrich(item: TrainingReferential, details: ReferentialVersionDetailsApiDto): TrainingReferential {
    const definitions = Array.isArray(details?.competencies) ? details.competencies : [];
    const parents = definitions.filter((definition) => !this.text(definition.parentId));
    const competencies: ReferentialCompetency[] = parents.map((definition) => ({
      id: this.text(definition.id),
      code: this.text(definition.code),
      label: this.text(definition.title),
      description: "",
      subCompetencies: definitions
        .filter((candidate) => this.text(candidate.parentId) === this.text(definition.id))
        .sort((a, b) => this.number(a.sortOrder) - this.number(b.sortOrder))
        .map((candidate) => ({
          id: this.text(candidate.id),
          code: this.text(candidate.code),
          label: this.text(candidate.title),
        })),
    }));

    const certificationSteps: ReferentialCertificationStep[] = (
      Array.isArray(details?.certificationSteps) ? details.certificationSteps : []
    )
      .slice()
      .sort((a, b) => this.number(a.sortOrder) - this.number(b.sortOrder))
      .map((step) => ({
        id: this.text(step.id),
        label: this.text(step.title),
        durationMinutes: this.number(step.durationMinutes),
        evaluator: this.evaluator(step.kind),
      }));

    return {
      ...item,
      competencies,
      sheetCount: this.number(details?.topicCount),
      publicationBlockers: details.publicationBlockers,
      volumes: (details.volumes ?? []).map(row => ({ id: row.code, label: row.label, category: row.category, hours: row.hours, mandatory: row.mandatory })),
      stageRequirements: (details.placements ?? []).map(row => ({ id: row.code, label: row.label, hours: row.hours, description: row.objective ?? "", mandatory: row.mandatory })),
      workplacePeriodTypes: [...new Set((details.workplacePeriodTypes ?? []).filter(code => typeof code === "string" && code.trim()))],
      certificationSchemeName: this.text(details?.certificationSchemeName),
      certificationSteps,
      linkedCohorts: (Array.isArray(details?.linkedCohorts) ? details.linkedCohorts : []).map((cohort) => ({
        id: this.text(cohort?.key) || this.text(cohort?.id),
        apiId: this.text(cohort?.id),
        name: this.text(cohort?.name),
        siteName: this.text(cohort?.siteName),
        start: this.text(cohort?.startDate),
        end: this.text(cohort?.endDate),
        studentCount: this.number(cohort?.studentCount),
        status: this.text(cohort?.status),
      })),
    };
  }

  private map(row: ReferentialApiDto): TrainingReferential {
    return {
      id: this.text(row?.key) || this.text(row?.id),
      apiId: this.text(row?.id),
      referentialId: this.text(row?.referentialId),
      programId: this.text(row?.programKey) || this.text(row?.programId),
      programApiId: this.text(row?.programId),
      familyCode: this.text(row?.familyCode) || null,
      code: this.text(row?.code),
      name: this.text(row?.name),
      version: this.text(row?.version),
      certificationCode: this.text(row?.certificationCode) || null,
      status: this.status(row?.status),
      effectiveFrom: this.text(row?.effectiveFrom),
      effectiveTo: this.text(row?.effectiveTo) || null,
      totalHours: this.number(row?.totalHours),
      enabledModules: this.modules(row?.enabledModules),
      competencies: [],
      volumes: [],
      sheetCount: this.number(row?.sheetCount),
      configuredSheetCount: this.number(row?.sheetCount),
      stageRequirements: [],
      requiredDocumentCount: this.number(row?.requiredDocumentCount),
      certificationSchemeName: "",
      certificationSteps: [],
      linkedCohorts: [],
      notes: this.text(row?.notesKey),
      notesKey: this.text(row?.notesKey) || null,
    };
  }

  private evaluator(kind: unknown): ReferentialCertificationStep["evaluator"] {
    const value = this.text(kind).toLowerCase();
    if (value.includes("system") || value.includes("automatic")) return "system";
    if (value.includes("trainer")) return "trainer";
    return "jury";
  }

  private modules(value: unknown): ProgramModule[] {
    return Array.isArray(value)
      ? (value.filter((item): item is ProgramModule => typeof item === "string") as ProgramModule[])
      : [];
  }

  private status(value: unknown): ReferentialStatus {
    return value === "active" || value === "archived" ? value : "draft";
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }

  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
}
