import { canEvaluateLearnerTopic, matchesSheetDossierEnrollment, resolveTopic, validTopicRows } from "../models/topic-followup";
import { ReportingApiService } from "../reporting/reporting-api.service";
import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  EvaluationLevel,
  PedagogicalSheet,
  SheetStatus,
} from "../models/sheets.models";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { RealtimeService } from "../realtime/realtime.service";
import { SessionService } from "../session/session.service";
import {
  StudentProfileApiService,
  type LearnerProfileApi,
  type TopicProgressApi,
  type UpdateTopicProgressApiRequest,
} from "../students/student-profile-api.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";

export interface SheetStudentOption {
  id: string;
  firstName: string;
  lastName: string;
}

export interface SheetStudentSummary extends SheetStudentOption {
  preparedSheets: number;
  presentedSheets: number;
  validatedSheets: number;
}

export interface SaveSheetEvaluationValue {
  studentId: string;
  sheetNumber?: number;
  topicId?: string;
  presentationDate: string;
  durationMinutes: number;
  levels: Record<string, EvaluationLevel>;
  positivePoints: string;
  improvements: string;
  generalComment: string;
  nextObjective: string;
  decision: "validated" | "rework";
}

@Injectable({ providedIn: "root" })
export class SheetsApiStoreService {
  private readonly api = inject(StudentProfileApiService);
  private readonly reporting = inject(ReportingApiService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly session = inject(SessionService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly realtime = inject(RealtimeService);

  private readonly learnersSignal = signal<LearnerProfileApi[]>([]);
  private readonly topicsSignal = signal<PedagogicalSheet[]>([]);
  private readonly selectedEnrollmentSignal = signal("");
  // Each SheetsComponent supplies its own scope. Null means not configured yet;
  // an empty enrollment explicitly means the standalone roster screen.
  private readonly configuredScope = signal<{enrollmentId: string; cohortId: string} | null>(null);
  scopeMatches(enrollmentId: string, cohortId: string): boolean {
    const current = this.configuredScope();
    return !!current && current.enrollmentId === enrollmentId && current.cohortId === cohortId;
  }
  configureScope(enrollmentId: string, cohortId: string): void {
    const next = {enrollmentId: this.text(enrollmentId), cohortId: this.text(cohortId)};
    const current = this.configuredScope();
    if (current?.enrollmentId === next.enrollmentId && current.cohortId === next.cohortId) return;
    this.configuredScope.set(next);
  }

  readonly selectedCohortId = computed(() => this.text(this.workspace.cohort()?.id));
  readonly cohortChoices = computed(() => this.workspace.contextCohorts());
  chooseCohort(id: string): void { this.workspace.selectContextCohort(id); }
  private readonly reloadRoster = signal(0);
  retryRoster(): void { this.reloadRoster.update(value => value + 1); }

  readonly loading = signal(false);
  readonly topicsLoading = signal(false);
  readonly loadError = signal(false);
  readonly topicsError = signal(false);
  private contextGeneration = 0;
  private topicsGeneration = 0;

  readonly students = computed<SheetStudentOption[]>(() =>
    this.learnersSignal().map((row) => ({
      id: this.text(row?.enrollmentId),
      firstName: this.text(row?.firstName),
      lastName: this.text(row?.lastName),
    })),
  );
  readonly sheets = this.topicsSignal.asReadonly();
  readonly selectedEnrollmentId = this.selectedEnrollmentSignal.asReadonly();
  private readonly confirmedRosterContext = signal("");
  private readonly confirmedTopicsContext = signal("");
  readonly dataAvailable = computed(() => this.confirmedTopicsContext() === this.contextKey() && this.confirmedRosterContext() === this.contextKey() && !!this.selectedEnrollmentSignal() && !this.loading() && !this.loadError() && !this.topicsLoading() && !this.topicsError());
  // A background reload may temporarily disable writes without invalidating the
  // last confirmed read for the same identity, organization and enrollment.
  readonly confirmedTopicSnapshot = computed(() => this.confirmedTopicsContext() === this.contextKey() &&
    this.confirmedRosterContext() === this.contextKey() && !!this.selectedEnrollmentSignal() &&
    !this.loadError() && !this.topicsError());
  readonly drawerContext = computed(() => JSON.stringify([this.contextKey(), this.selectedEnrollmentSignal()]));
  readonly sheetTotal = computed(() => this.topicsSignal().length);

  readonly currentEvaluator = computed(() => {
    const current = this.session.session();
    return (
      `${this.text(current?.firstName)} ${this.text(current?.lastName)}`.trim() ||
      this.text(current?.email)
    );
  });

  private readonly rosterFingerprint = computed(() => JSON.stringify([
    this.workspace.remoteWorkspaceLoaded(), this.contextKey(), this.reloadRoster()
  ]));

  constructor() {
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      this.rosterFingerprint();
      untracked(() => {
        const ready = this.workspace.remoteWorkspaceLoaded();
        const cohortApiIds = this.contextCohortIds();
        const selfOnly = this.session.role() === "stagiaire";
        const generation = ++this.contextGeneration;

        ++this.topicsGeneration;
        this.topicsLoading.set(false);
        this.learnersSignal.set([]);
        this.confirmedRosterContext.set("");
        this.confirmedTopicsContext.set("");
        this.topicsSignal.set([]);
        this.selectedEnrollmentSignal.set("");
        this.loadError.set(false);
        this.topicsError.set(false);

        if (!this.configuredScope() || !ready || !cohortApiIds.length || (selfOnly && !this.workspace.cohort()?.apiId)) { this.loading.set(false); return; }
        void this.loadLearners(cohortApiIds, selfOnly, generation);
      });
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event || !(event.typeKey === "pedagora.learning.topic-progress.updated.v1" || /^pedagora\.training\.session\./.test(event.typeKey)))
        return;
      untracked(() => {
        const enrollmentId = this.selectedEnrollmentSignal();
        if (enrollmentId)
          void this.loadTopics(enrollmentId, ++this.topicsGeneration, false);
      });
    });
  }

  selectStudent(enrollmentId: string): void {
    const normalized = this.text(enrollmentId);
    const locked = this.configuredScope()?.enrollmentId;
    if (locked && normalized !== locked) return;
    if (normalized === this.selectedEnrollmentSignal()) return;
    if (normalized && (this.confirmedRosterContext() !== this.contextKey() || !this.students().some(item => item.id === normalized))) return;
    ++this.topicsGeneration;
    this.topicsLoading.set(false);
    this.confirmedTopicsContext.set("");
    this.selectedEnrollmentSignal.set(normalized);
    this.topicsSignal.set([]);
    this.topicsError.set(false);
    if (normalized) void this.loadTopics(normalized, ++this.topicsGeneration);
  }

  studentSummary(enrollmentId: string): SheetStudentSummary {
    const student = this.students().find(
      (item) => item.id === enrollmentId,
    ) ?? {
      id: "",
      firstName: "",
      lastName: "",
    };
    const sheets =
      enrollmentId === this.selectedEnrollmentSignal()
        ? this.topicsSignal()
        : [];
    return {
      ...student,
      preparedSheets: sheets.filter((item) => item.status !== "not_started")
        .length,
      presentedSheets: sheets.filter(
        (item) =>
          item.status === "presented" ||
          item.status === "validated" ||
          item.status === "rework",
      ).length,
      validatedSheets: sheets.filter((item) => item.status === "validated")
        .length,
    };
  }

  reworkCount(): number {
    return this.topicsSignal().filter((item) => item.status === "rework")
      .length;
  }

  topicByNumber(number: number): PedagogicalSheet | null {
    return (
      this.topicsSignal().find((item) => item.number === this.number(number)) ??
      null
    );
  }

  async savePreparation(topicId: string, content: string, submit: boolean): Promise<boolean> {
    const enrollmentId = this.selectedEnrollmentSignal();
    if (this.session.role() !== "stagiaire" || !this.dataAvailable() || !enrollmentId || !topicId ||
        !this.topicById(topicId) || !["not_started","in_progress","rework"].includes(this.topicById(topicId)!.status) || content.length > 8000 || (submit && !content.trim())) {
      this.notifications.error("sheets.preparation.invalid", "/fiches");
      return false;
    }
    const generation = this.contextGeneration;
    const context = this.contextKey();
    try {
      const updated = await firstValueFrom(this.api.saveTopicPreparation(enrollmentId, topicId, content, submit));
      if (generation !== this.contextGeneration || context !== this.contextKey() || enrollmentId !== this.selectedEnrollmentSignal()) return false;
      if (updated?.topicId !== topicId || !validTopicRows([updated])) throw new Error("Invalid topic receipt");
      const mapped = this.mapTopic(updated);
      ++this.topicsGeneration;
      this.topicsLoading.set(false);
      this.topicsSignal.update(items => items.map(item => item.topicId === topicId ? mapped : item));
      this.topicsError.set(false);
      return true;
    } catch {
      if (context === this.contextKey() && enrollmentId === this.selectedEnrollmentSignal()) this.notifications.error("sheets.preparation.saveFailed", "/fiches");
      return false;
    }
  }

  private topicById(id: string): PedagogicalSheet | undefined {
    return this.topicsSignal().find(item => item.topicId === id);
  }

  async saveEvaluation(
    value: SaveSheetEvaluationValue,
  ): Promise<PedagogicalSheet | null> {
    const enrollmentId = this.text(value.studentId);
    if (!this.dataAvailable() || !canEvaluateLearnerTopic(this.session.role(), this.session.session()?.permissions ?? []) ||
        !this.students().some(item => item.id === enrollmentId) || !this.currentEvaluator()) {
      this.notifications.error("s07.sheets.invalidContext", "/fiches");
      return null;
    }
    const current = resolveTopic(this.topicsSignal(), value.topicId, value.sheetNumber);
    if (
      !enrollmentId ||
      enrollmentId !== this.selectedEnrollmentSignal() ||
      !current?.topicId
    ) {
      this.notifications.error("sheets.real.saveFailed", "/fiches");
      return null;
    }

    if (!value.presentationDate || !Number.isFinite(value.durationMinutes) || value.durationMinutes < 1 || value.durationMinutes > 180) {
      this.notifications.error("s07.sheets.dateDurationRequired", "/fiches");
      return null;
    }
    const evaluationCriteria = Object.entries(value.levels ?? {})
      .filter(([code]) => Boolean(this.text(code)))
      .map(([code, level]) => ({
        code: this.text(code),
        level: this.evaluationLevel(level),
      }));

    const request: UpdateTopicProgressApiRequest = {
      status: value.decision === "rework" ? "rework" : "validated",
      preparationDate: current.preparationDate || null,
      presentationDate: this.nullableText(value.presentationDate),
      presentationDurationMinutes:
        this.number(value.durationMinutes) > 0
          ? this.number(value.durationMinutes)
          : null,
      evaluatorDisplayName: null,
      positivePoints: this.nullableText(value.positivePoints),
      improvements: this.nullableText(value.improvements),
      comment: this.nullableText(value.generalComment),
      nextObjective: this.nullableText(value.nextObjective),
      evaluationCriteria,
    };

    const generation = this.contextGeneration;
    const context = this.contextKey();
    try {
      const updated = await firstValueFrom(
        this.api.updateTopic(enrollmentId, current.topicId, request),
      );
      if (generation !== this.contextGeneration || context !== this.contextKey() || enrollmentId !== this.selectedEnrollmentSignal()) return null;
      if (updated?.topicId !== current.topicId || !validTopicRows([updated])) throw new Error("Invalid topic receipt");
      const mapped = this.mapTopic(updated);
      // A GET started before this confirmed write must not overwrite the saved evaluation.
      ++this.topicsGeneration;
      this.topicsLoading.set(false);
      this.topicsSignal.update((items) =>
        items.map((item) => (item.topicId === mapped.topicId ? mapped : item)),
      );
      this.topicsError.set(false);
      return mapped;
    } catch {
      if (context === this.contextKey() && enrollmentId === this.selectedEnrollmentSignal()) this.notifications.error("sheets.real.saveFailed", "/fiches");
      return null;
    }
  }

  private contextCohortIds(): string[] {
    const selected = this.text(this.workspace.cohort()?.apiId);
    if (selected) return [selected];
    const site = this.workspace.site();
    const cohorts = this.workspace.program()
      ? this.workspace.cohorts()
      : site
        ? this.workspace.siteCohorts(site.id)
        : this.workspace.sites().flatMap((item) => this.workspace.siteCohorts(item.id));
    return [...new Set(cohorts.map((row) => this.text(row?.apiId)).filter(Boolean))];
  }

  private contextKey(): string {
    const user = this.session.session();
    return JSON.stringify([user?.userId, user?.organizationId, this.session.role(), this.workspace.selection(), this.contextCohortIds().sort(), this.configuredScope(), [...(user?.roles ?? [])].sort(), [...(user?.permissions ?? [])].sort()]);
  }

  private async ownLearner(cohortId: string): Promise<LearnerProfileApi[]> {
    const row = await firstValueFrom(this.reporting.myLearnerDashboard(cohortId));
    if (!row?.enrollmentId || row.enrollmentId === "00000000-0000-0000-0000-000000000000") return [];
    return [{ enrollmentId: row.enrollmentId, learnerProfileId: row.learnerProfileId, cohortId,
      firstName: row.firstName, lastName: row.lastName, enrollmentStatus: row.enrollmentStatus,
      email: "", phone: null, birthDate: null, enrolledOn: "" }];
  }

  private async loadLearners(
    cohortApiIds: string[],
    selfOnly: boolean,
    generation: number,
  ): Promise<void> {
    this.loading.set(true);
    const context = this.contextKey();
    try {
      const locked = this.configuredScope();
      // The dossier comes with a verified enrollment and cohort. Fetch exactly
      // that enrollment, never the first row of a promotion or another learner.
      if (locked?.enrollmentId && (!locked.cohortId || !cohortApiIds.includes(locked.cohortId))) {
        throw new Error("SHEET_DOSSIER_COHORT_OUT_OF_SCOPE");
      }
      const outcomes = selfOnly
        ? [{ status: "fulfilled" as const, value: await this.ownLearner(locked?.cohortId || cohortApiIds[0]) }]
        : locked?.enrollmentId
          ? [{ status: "fulfilled" as const, value: [await firstValueFrom(this.api.enrollment(locked.enrollmentId))] }]
          : await Promise.allSettled(
              cohortApiIds.map((id) => firstValueFrom(this.api.cohortLearners(id))),
            );
      const failed = outcomes.some((result) => result.status === "rejected");
      const rows = outcomes.flatMap((result) =>
        result.status === "fulfilled" && Array.isArray(result.value)
          ? result.value
          : [],
      );
      if (generation !== this.contextGeneration || context !== this.contextKey()) return;

      this.learnersSignal.set(
        Array.from(
          new Map(
            rows.map((row) => {
              const learner = this.normalizeLearner(row);
              return [learner.enrollmentId, learner] as const;
            }).filter(([id, learner]) => Boolean(id) && (selfOnly || cohortApiIds.includes(learner.cohortId)) &&
              matchesSheetDossierEnrollment(learner, locked)),
          ).values(),
        ),
      );
      const lockedUnavailable = !!locked?.enrollmentId && this.learnersSignal().length !== 1;
      this.confirmedRosterContext.set(context);
      this.loadError.set(failed || lockedUnavailable);
      if (failed || lockedUnavailable) this.notifications.error("sheets.real.rosterFailed", "/fiches");

      const current = this.selectedEnrollmentSignal();
      const selected = this.learnersSignal().some(
        (row) => row.enrollmentId === current,
      )
        ? current
        : (this.learnersSignal()[0]?.enrollmentId ?? "");
      this.selectedEnrollmentSignal.set(selected);
      if (selected) void this.loadTopics(selected, ++this.topicsGeneration);
    } catch {
      if (generation === this.contextGeneration && context === this.contextKey()) {
        this.learnersSignal.set([]);
        this.topicsSignal.set([]);
        this.loadError.set(true);
        this.notifications.error("sheets.real.rosterFailed", "/fiches");
      }
    } finally {
      if (generation === this.contextGeneration && context === this.contextKey()) this.loading.set(false);
    }
  }

  private async loadTopics(
    enrollmentId: string,
    generation: number,
    notify = true,
  ): Promise<void> {
    const context = this.contextKey();
    if (this.confirmedRosterContext() !== context || enrollmentId !== this.selectedEnrollmentSignal()) { this.topicsLoading.set(false); return; }
    this.topicsLoading.set(true);
    try {
      const rows = await firstValueFrom(this.api.topics(enrollmentId));
      if (
        generation !== this.topicsGeneration || context !== this.contextKey() ||
        enrollmentId !== this.selectedEnrollmentSignal()
      )
        return;
      if (!validTopicRows(rows)) throw new Error("Invalid topic response");
      this.topicsSignal.set(
        (Array.isArray(rows) ? rows : []).map((row) => this.mapTopic(row)),
      );
      this.confirmedTopicsContext.set(context);
      this.topicsError.set(false);
    } catch {
      if (
        generation === this.topicsGeneration && context === this.contextKey() &&
        enrollmentId === this.selectedEnrollmentSignal()
      ) {
        // Keep the last confirmed topics for this enrollment on transient GET errors.
        // selectStudent() and the workspace effect already clear data on context changes.
        this.topicsError.set(true);
        if (notify)
          this.notifications.error("sheets.real.topicsFailed", "/fiches");
      }
    } finally {
      if (generation === this.topicsGeneration && context === this.contextKey()) this.topicsLoading.set(false);
    }
  }

  private normalizeLearner(row: LearnerProfileApi): LearnerProfileApi {
    return {
      enrollmentId: this.text(row?.enrollmentId),
      learnerProfileId: this.text(row?.learnerProfileId),
      cohortId: this.text(row?.cohortId),
      firstName: this.text(row?.firstName),
      lastName: this.text(row?.lastName),
      email: this.text(row?.email),
      phone: this.nullableText(row?.phone),
      birthDate: this.nullableText(row?.birthDate),
      enrollmentStatus: this.text(row?.enrollmentStatus),
      enrolledOn: this.text(row?.enrolledOn),
    };
  }

  private mapTopic(row: TopicProgressApi): PedagogicalSheet {
    const levels: Record<string, EvaluationLevel> = {};
    for (const criterion of Array.isArray(row?.evaluationCriteria)
      ? row.evaluationCriteria
      : []) {
      const code = this.text(criterion?.code);
      if (code) levels[code] = this.evaluationLevel(criterion?.level);
    }

    return {
      topicId: this.text(row?.topicId),
      documentaryClassification: row?.documentaryClassification ?? null,
      number: this.number(row?.number),
      titleKey: this.text(row?.title),
      status: this.status(row?.status),
      preparationDate: this.text(row?.preparationDate),
      preparationContent: this.text(row?.preparationContent),
      presentationDate: this.text(row?.presentationDate),
      durationMinutes: this.number(row?.presentationDurationMinutes),
      evaluator: this.text(row?.evaluatorDisplayName),
      commentKey: this.text(row?.comment),
      positivePoints: this.text(row?.positivePoints),
      improvements: this.text(row?.improvements),
      generalComment: this.text(row?.comment),
      nextObjective: this.text(row?.nextObjective),
      evaluationLevels: levels,
    };
  }

  private status(value: unknown): SheetStatus {
    const status = this.text(value).toLowerCase();
    return status === "in_progress" ||
      status === "ready" ||
      status === "presented" ||
      status === "validated" ||
      status === "rework"
      ? status
      : "not_started";
  }

  private evaluationLevel(value: unknown): EvaluationLevel {
    const level = this.text(value).toLowerCase();
    if (level === "acquired" || level === "review") return level;
    return "in_progress";
  }

  private nullableText(value: unknown): string | null {
    const text = this.text(value).trim();
    return text || null;
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }

  private number(value: unknown): number {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }
}
