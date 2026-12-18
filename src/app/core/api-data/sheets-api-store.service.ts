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
  sheetNumber: number;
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
  private readonly workspace = inject(WorkspaceContextService);
  private readonly session = inject(SessionService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly realtime = inject(RealtimeService);

  private readonly learnersSignal = signal<LearnerProfileApi[]>([]);
  private readonly topicsSignal = signal<PedagogicalSheet[]>([]);
  private readonly selectedEnrollmentSignal = signal("");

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
  readonly sheetTotal = computed(() => this.topicsSignal().length);

  readonly currentEvaluator = computed(() => {
    const current = this.session.session();
    return (
      `${this.text(current?.firstName)} ${this.text(current?.lastName)}`.trim() ||
      this.text(current?.email)
    );
  });

  constructor() {
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      const ready = this.workspace.remoteWorkspaceLoaded();
      const cohortApiIds = this.contextCohortIds();
      const selfOnly = this.session.role() === "stagiaire";
      this.session.session(); // Identity and grant changes invalidate the roster.
      this.reloadRoster();
      const generation = ++this.contextGeneration;

      this.learnersSignal.set([]);
      this.topicsSignal.set([]);
      this.selectedEnrollmentSignal.set("");
      this.loadError.set(false);
      this.topicsError.set(false);

      if (!ready || (!selfOnly && !cohortApiIds.length)) { this.loading.set(false); return; }
      void this.loadLearners(cohortApiIds, selfOnly, generation);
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
    if (normalized === this.selectedEnrollmentSignal()) return;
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
    if (this.session.role() !== "stagiaire" || !enrollmentId || !topicId ||
        !this.topicById(topicId) || content.length > 8000 || (submit && !content.trim())) {
      this.notifications.error("sheets.preparation.invalid", "/fiches");
      return false;
    }
    const generation = this.contextGeneration;
    try {
      const updated = await firstValueFrom(this.api.saveTopicPreparation(enrollmentId, topicId, content, submit));
      if (generation !== this.contextGeneration || enrollmentId !== this.selectedEnrollmentSignal()) return false;
      const mapped = this.mapTopic(updated);
      ++this.topicsGeneration;
      this.topicsLoading.set(false);
      this.topicsSignal.update(items => items.map(item => item.topicId === topicId ? mapped : item));
      this.topicsError.set(false);
      return true;
    } catch {
      this.notifications.error("sheets.preparation.saveFailed", "/fiches");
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
    if (!(this.session.session()?.permissions ?? []).some(value => /^(pedagora\.)?sheets\.manage$/i.test(value)) ||
        !this.students().some(item => item.id === enrollmentId) || !this.currentEvaluator()) {
      this.notifications.error("s07.sheets.invalidContext", "/fiches");
      return null;
    }
    const current = this.topicByNumber(value.sheetNumber);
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
    try {
      const updated = await firstValueFrom(
        this.api.updateTopic(enrollmentId, current.topicId, request),
      );
      if (generation !== this.contextGeneration || enrollmentId !== this.selectedEnrollmentSignal()) return null;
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
      this.notifications.error("sheets.real.saveFailed", "/fiches");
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

  private async loadLearners(
    cohortApiIds: string[],
    selfOnly: boolean,
    generation: number,
  ): Promise<void> {
    this.loading.set(true);
    try {
      const outcomes = selfOnly
        ? [{ status: "fulfilled" as const, value: [await firstValueFrom(this.api.self())] }]
        : await Promise.allSettled(
            cohortApiIds.map((id) => firstValueFrom(this.api.cohortLearners(id))),
          );
      const failed = outcomes.some((result) => result.status === "rejected");
      const rows = outcomes.flatMap((result) =>
        result.status === "fulfilled" && Array.isArray(result.value)
          ? result.value
          : [],
      );
      if (generation !== this.contextGeneration) return;

      this.learnersSignal.set(
        Array.from(
          new Map(
            rows.map((row) => {
              const learner = this.normalizeLearner(row);
              return [learner.enrollmentId, learner] as const;
            }).filter(([id, learner]) => Boolean(id) && (selfOnly || cohortApiIds.includes(learner.cohortId))),
          ).values(),
        ),
      );
      this.loadError.set(failed);
      if (failed) this.notifications.error("sheets.real.rosterFailed", "/fiches");

      const current = this.selectedEnrollmentSignal();
      const selected = this.learnersSignal().some(
        (row) => row.enrollmentId === current,
      )
        ? current
        : (this.learnersSignal()[0]?.enrollmentId ?? "");
      this.selectedEnrollmentSignal.set(selected);
      if (selected) void this.loadTopics(selected, ++this.topicsGeneration);
    } catch {
      if (generation === this.contextGeneration) {
        this.learnersSignal.set([]);
        this.topicsSignal.set([]);
        this.loadError.set(true);
        this.notifications.error("sheets.real.rosterFailed", "/fiches");
      }
    } finally {
      if (generation === this.contextGeneration) this.loading.set(false);
    }
  }

  private async loadTopics(
    enrollmentId: string,
    generation: number,
    notify = true,
  ): Promise<void> {
    this.topicsLoading.set(true);
    try {
      const rows = await firstValueFrom(this.api.topics(enrollmentId));
      if (
        generation !== this.topicsGeneration ||
        enrollmentId !== this.selectedEnrollmentSignal()
      )
        return;
      this.topicsSignal.set(
        (Array.isArray(rows) ? rows : []).map((row) => this.mapTopic(row)),
      );
      this.topicsError.set(false);
    } catch {
      if (
        generation === this.topicsGeneration &&
        enrollmentId === this.selectedEnrollmentSignal()
      ) {
        // Keep the last confirmed topics for this enrollment on transient GET errors.
        // selectStudent() and the workspace effect already clear data on context changes.
        this.topicsError.set(true);
        if (notify)
          this.notifications.error("sheets.real.topicsFailed", "/fiches");
      }
    } finally {
      if (generation === this.topicsGeneration) this.topicsLoading.set(false);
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
