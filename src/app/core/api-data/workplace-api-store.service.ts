import { AccessPolicyService } from "../access/access-policy.service";
import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { firstValueFrom } from "rxjs";
import { apiErrorCode } from "../errors/api-error-code";
import type { InternshipPeriod } from "../models/internships.models";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { RealtimeService } from "../realtime/realtime.service";
import { SessionService } from "../session/session.service";
import { StudentProfileApiService } from "../students/student-profile-api.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";
import { WorkplaceApiService } from "../workplace/workplace-api.service";
import type {
  CohortLearnerDto,
  CreateWorkplacePeriodPayload,
  WorkplacePeriodDto,
} from "../workplace/workplace.models";

export interface WorkplaceStudentOption {
  id: string;
  firstName: string;
  lastName: string;
}

export interface CreateWorkplacePeriodValue {
  studentId: string;
  company: string;
  city: string;
  tutor: string;
  tutorEmail: string;
  tutorPhone: string;
  startDate: string;
  endDate: string;
  plannedHours: number;
  agreementReceived: boolean;
  notes: string;
}

@Injectable({ providedIn: "root" })
export class WorkplaceApiStoreService {
  private readonly workplaceAccess = inject(AccessPolicyService);
  private readonly api = inject(WorkplaceApiService);
  private readonly learnerApi = inject(StudentProfileApiService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly session = inject(SessionService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly realtime = inject(RealtimeService);

  private readonly rowsSignal = signal<WorkplacePeriodDto[]>([]);
  private readonly learnersSignal = signal<CohortLearnerDto[]>([]);
  private readonly periodTypesSignal = signal<string[]>([]);

  readonly selectedCohortId = computed(() => this.text(this.workspace.cohort()?.id));
  readonly cohortChoices = computed(() => this.workspace.contextCohorts());
  chooseCohort(id: string): void { this.workspace.selectContextCohort(id); }
  private readonly reloadRoster = signal(0);
  retryRoster(): void { this.reloadRoster.update(value => value + 1); }

  readonly loading = signal(false);
  readonly creating = signal(false);
  readonly createError = signal("");
  readonly changing = signal(false);
  readonly loadError = signal(false);
  readonly typesError = signal(false);
  private generation = 0;
  private request = 0;

  readonly students = computed<WorkplaceStudentOption[]>(() =>
    this.learnersSignal().map((learner) => ({
      id: this.text(learner.enrollmentId),
      firstName: this.text(learner.firstName),
      lastName: this.text(learner.lastName),
    })),
  );

  // Civil dates of the selected cohort, exposed for stage-period validation.
  // Do not convert YYYY-MM-DD to a JavaScript Date or UTC timestamp.
  readonly cohortStartDate = computed(() => this.text(this.workspace.cohort()?.start).slice(0, 10));
  readonly cohortEndDate = computed(() => this.text(this.workspace.cohort()?.end).slice(0, 10));

  readonly periodTypes = this.periodTypesSignal.asReadonly();
  readonly defaultPlannedHours = computed(() => 0);
  readonly periods = computed<InternshipPeriod[]>(() =>
    this.rowsSignal().map((row) => this.toPeriod(row)),
  );

  constructor() {
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      const ready = this.workspace.remoteWorkspaceLoaded();
      const cohortApiId = this.text(this.workspace.cohort()?.apiId);
      const availableCohortIds = this.contextCohortIds();
      const referentialVersionId = this.text(
        this.workspace.cohort()?.referentialVersionId,
      );
      const role = this.session.role();
      this.session.session(); // Identity and grant changes invalidate the roster.
      this.reloadRoster();
      const generation = ++this.generation;

      this.rowsSignal.set([]);
      this.learnersSignal.set([]);
      this.periodTypesSignal.set([]);
      this.loadError.set(false);
      this.typesError.set(false);

      if (!this.workplaceAccess.can("internships.view")) { this.loading.set(false); return; }
      if (ready && !cohortApiId && availableCohortIds.length) {
        void this.loadBroadContext(availableCohortIds, role, generation);
      } else if (ready && cohortApiId) {
        void this.loadContext(
          cohortApiId,
          referentialVersionId,
          role,
          generation,
        );
      } else this.loading.set(false);
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event || !/^pedagora\.workplace\./.test(event.typeKey)) return;
      untracked(() => { if (this.workspace.remoteWorkspaceLoaded() && this.workplaceAccess.can("internships.view")) void this.reload(false); });
    });
  }

  async reload(notify = true): Promise<boolean> {
    if (!this.workplaceAccess.can("internships.view")) return false;
    const cohortApiId = this.text(this.workspace.cohort()?.apiId);
    const referentialVersionId = this.text(
      this.workspace.cohort()?.referentialVersionId,
    );
    if (!cohortApiId && this.contextCohortIds().length) {
      return this.loadBroadContext(this.contextCohortIds(), this.session.role(), this.generation, notify);
    }
    if (!cohortApiId) {
      this.rowsSignal.set([]);
      this.learnersSignal.set([]);
      this.periodTypesSignal.set([]);
      return true;
    }
    return this.loadContext(
      cohortApiId,
      referentialVersionId,
      this.session.role(),
      this.generation,
      notify,
    );
  }

  async changeLifecycle(id: string, action: "cancel" | "archive" | "delete", reason: string | null): Promise<boolean> {
    if (!this.canManage() || this.changing() || !this.rowsSignal().some(row => row.id === id)) return false;
    const generation = this.generation;
    const scope = this.scopeFingerprint();
    this.changing.set(true);
    try {
      await this.api.changeLifecycle(id, action, reason);
      if (!this.isCurrentScope(generation, scope)) return false;
      await this.reload(true);
      return this.isCurrentScope(generation, scope);
    } catch {
      this.notifications.error("internships.lifecycle.error", "/stages");
      return false;
    } finally { this.changing.set(false); }
  }
  async reassignTutor(periodId: string, tutorName: string, tutorEmail: string, tutorPhone: string): Promise<boolean> {
    if (!this.canManage() || this.changing() || !this.rowsSignal().some(row => row.id === periodId)) return false;
    const generation = this.generation;
    const scope = this.scopeFingerprint();
    this.changing.set(true);
    try {
      await this.api.reassignTutor(periodId, tutorName.trim(), tutorEmail.trim(), tutorPhone.trim() || null);
      if (!this.isCurrentScope(generation, scope)) return false;
      await this.reload(true);
      return this.isCurrentScope(generation, scope);
    } catch {
      this.notifications.error("internships.tutorReassign.error", "/stages");
      return false;
    } finally { this.changing.set(false); }
  }

  async create(
    value: CreateWorkplacePeriodValue,
  ): Promise<WorkplacePeriodDto | null> {
    if (this.creating() || !this.canManage()) return null;
    this.createError.set("");
    if (this.loading() || this.loadError() || this.typesError()) {
      this.createError.set("productionQa.rosterUnavailable");
      this.notifications.error("productionQa.rosterUnavailable", "/stages");
      return null;
    }
    const generation = this.generation;
    const scope = this.scopeFingerprint();

    const enrollmentId = this.text(value.studentId);
    // Creation requires a selected cohort, otherwise the referential/type is ambiguous.
    if (!this.text(this.workspace.cohort()?.apiId)) {
      this.createError.set("productionQa.chooseCohort");
      this.notifications.error("productionQa.chooseCohort", "/stages");
      return null;
    }
    if (!this.learnersSignal().some((item) => this.text(item.enrollmentId) === enrollmentId)) {
      this.createError.set("productionQa.rosterEmpty");
      this.notifications.error("productionQa.rosterEmpty", "/stages");
      return null;
    }
    // A stage period must remain creatable even when the referential has not yet
    // configured activity/document requirements. The backend accepts STAGE only
    // as a bootstrap type when no workplace period type exists for the referential.
    const periodTypeCode = this.periodTypesSignal()[0] ?? "STAGE";
    if (
      !enrollmentId ||
      !this.text(value.startDate) ||
      !this.text(value.endDate) ||
      this.number(value.plannedHours) <= 0 ||
      this.text(value.endDate) < this.text(value.startDate)
    ) {
      this.createError.set("internships.real.createError");
      this.notifications.error("internships.real.createError", "/stages");
      return null;
    }

    const payload: CreateWorkplacePeriodPayload = {
      enrollmentId,
      periodTypeCode,
      company: this.text(value.company).trim(),
      city: this.text(value.city).trim(),
      tutorName: this.text(value.tutor).trim(),
      tutorEmail: this.optionalText(value.tutorEmail) ?? undefined,
      tutorPhone: this.optionalText(value.tutorPhone) ?? undefined,
      startDate: this.text(value.startDate),
      endDate: this.text(value.endDate),
      plannedHours: this.number(value.plannedHours),
      agreementReceived: Boolean(value.agreementReceived),
      notes: this.optionalText(value.notes) ?? undefined,
    };

    this.creating.set(true);
    try {
      const created = this.normalize(await this.api.createPeriod(payload));
      if (!this.isCurrentScope(generation, scope)) return null;
      this.rowsSignal.update((items) => [
        created,
        ...items.filter((item) => item.id !== created.id),
      ]);
      await this.reload(false);
      return this.isCurrentScope(generation, scope) ? created : null;
    } catch (error) {
      if (this.isCurrentScope(generation, scope)) {
        const code = apiErrorCode(error);
        const known = ["WORKPLACE_DATE_RANGE_INVALID", "WORKPLACE_PERIOD_OVERLAP", "WORKPLACE_PERIOD_TYPE_INVALID", "WORKPLACE_ENROLLMENT_NOT_ELIGIBLE"];
        const key = known.includes(code) ? `productionQa.stage.${code}` : "internships.real.createError";
        this.createError.set(key);
        this.notifications.error(key, "/stages");
      }
      return null;
    } finally {
      this.creating.set(false);
    }
  }

  canManage(): boolean {
    return this.workspace.remoteWorkspaceLoaded() && (this.session.session()?.permissions ?? []).some(value =>
      /^(pedagora\.)?internships\.manage$/i.test(value));
  }

  private scopeFingerprint(): string {
    const user = this.session.session();
    return JSON.stringify([this.workspace.selection(), user?.userId, user?.organizationId]);
  }

  private isCurrentScope(generation: number, scope: string): boolean {
    return this.canManage() && generation === this.generation && scope === this.scopeFingerprint();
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

  private async loadBroadContext(
    cohortIds: string[],
    role: string,
    generation: number,
    notify = true,
  ): Promise<boolean> {
    const request = ++this.request;
    this.loading.set(true);
    this.periodTypesSignal.set([]);
    const tasks = await Promise.allSettled(
      role === "stagiaire"
        ? [ (async () => {
            const self = await firstValueFrom(this.learnerApi.self());
            const enrollmentId = this.text(self?.enrollmentId);
            return {
              periods: enrollmentId ? await this.api.getMyPeriods(enrollmentId) : [],
              learners: enrollmentId ? [{
                enrollmentId,
                firstName: this.text(self?.firstName),
                lastName: this.text(self?.lastName),
                displayName: `${this.text(self?.firstName)} ${this.text(self?.lastName)}`.trim(),
                externalKey: null,
              }] : [],
            };
          })() ]
        : cohortIds.map(async (id) => ({
            periods: await this.api.getPeriods(id),
            learners: await this.api.getLearners(id),
          })),
    );
    if (generation !== this.generation || request !== this.request) return false;
    const successful = tasks.flatMap((item) =>
      item.status === "fulfilled" ? [item.value] : [],
    );
    const failed = tasks.some((item) => item.status === "rejected");
    this.rowsSignal.set(Array.from(new Map(successful
      .flatMap((item) => Array.isArray(item.periods) ? item.periods : [])
      .map((row) => { const mapped = this.normalize(row); return [mapped.id, mapped] as const; })
      .filter(([id]) => Boolean(id))).values()));
    this.learnersSignal.set(Array.from(new Map(successful
      .flatMap((item) => Array.isArray(item.learners) ? item.learners : [])
      .map((row) => { const mapped = this.normalizeLearner(row); return [mapped.enrollmentId, mapped] as const; })
      .filter(([id]) => Boolean(id))).values()));
    this.loadError.set(failed);
    this.loading.set(false);
    if (failed && notify) this.notifications.error("internships.real.loadError", "/stages");
    return !failed;
  }

  private async loadContext(
    cohortApiId: string,
    referentialVersionId: string,
    role: string,
    generation: number,
    notify = true,
  ): Promise<boolean> {
    const request = ++this.request;
    this.loading.set(true);
    let ok = true;

    const periodTask = (async () => {
      try {
        let rows: WorkplacePeriodDto[] = [];
        if (role === "stagiaire") {
          const self = await firstValueFrom(this.learnerApi.self());
          const enrollmentId = this.text(self?.enrollmentId);
          rows = enrollmentId ? await this.api.getMyPeriods(enrollmentId) : [];
          if (generation !== this.generation || request !== this.request) return;
          this.learnersSignal.set(
            enrollmentId
              ? [
                  {
                    enrollmentId,
                    firstName: this.text(self?.firstName),
                    lastName: this.text(self?.lastName),
                    displayName:
                      `${this.text(self?.firstName)} ${this.text(self?.lastName)}`.trim(),
                    externalKey: null,
                  },
                ]
              : [],
          );
        } else {
          rows = await this.api.getPeriods(cohortApiId);
        }
        if (generation === this.generation && request === this.request) {
          this.rowsSignal.set(
            (Array.isArray(rows) ? rows : []).map((row) => this.normalize(row)),
          );
          this.loadError.set(false);
        }
      } catch {
        ok = false;
        if (generation === this.generation && request === this.request) {
          this.rowsSignal.set([]);
          this.loadError.set(true);
          if (notify)
            this.notifications.error("internships.real.loadError", "/stages");
        }
      }
    })();

    const learnersTask =
      role === "stagiaire"
        ? Promise.resolve()
        : (async () => {
            try {
              const learners = await this.api.getLearners(cohortApiId);
              if (generation === this.generation && request === this.request) {
                this.learnersSignal.set(
                  (Array.isArray(learners) ? learners : []).map((row) =>
                    this.normalizeLearner(row),
                  ),
                );
              }
            } catch {
              ok = false;
              if (generation === this.generation && request === this.request) {
                this.learnersSignal.set([]);
                if (notify)
                  this.notifications.error(
                    "internships.real.loadError",
                    "/stages",
                  );
              }
            }
          })();

    const typesTask = (async () => {
      if (
        !this.canManage() ||
        !referentialVersionId
      ) {
        if (generation === this.generation && request === this.request) this.periodTypesSignal.set([]);
        return;
      }
      try {
        const types = await this.api.getPeriodTypes(referentialVersionId);
        if (generation === this.generation && request === this.request) {
          this.periodTypesSignal.set(
            (Array.isArray(types) ? types : [])
              .map((value) => this.text(value).trim())
              .filter(Boolean)
              .sort(),
          );
          this.typesError.set(false);
        }
      } catch {
        ok = false;
        if (generation === this.generation && request === this.request) {
          this.periodTypesSignal.set([]);
          this.typesError.set(true);
          if (notify)
            this.notifications.error("internships.real.typesError", "/stages");
        }
      }
    })();

    await Promise.all([periodTask, learnersTask, typesTask]);
    if (generation === this.generation && request === this.request)
      { this.loadError.set(!ok); this.loading.set(false); }
    return ok;
  }

  private toPeriod(row: WorkplacePeriodDto): InternshipPeriod {
    const normalized = this.normalize(row);
    return {
      id: normalized.id,
      studentId: normalized.enrollmentId,
      agreementReceived: normalized.agreementReceived,
      studentName: normalized.learnerDisplayName,
      company: normalized.company,
      city: normalized.city,
      tutor: normalized.tutorName,
      tutorEmail: normalized.tutorEmail ?? "",
      tutorPhone: normalized.tutorPhone ?? "",
      startDate: this.displayDate(normalized.startDate),
      endDate: this.displayDate(normalized.endDate),
      plannedHours: normalized.plannedHours,
      completedHours: normalized.completedHours,
      status: normalized.status,
      trainerVisible: normalized.trainerVisible,
      activities: normalized.activities.map((activity) => ({
        labelKey:
          this.text(activity.labelKey) ||
          this.text(activity.title) ||
          this.text(activity.code),
        status: activity.status,
      })),
      tutorObservationKey: this.text(normalized.tutorObservation),
      evaluations: normalized.evaluations.map((evaluation) => ({
        id: evaluation.id,
        kind: evaluation.kind,
        evaluatorDisplayName: evaluation.evaluatorDisplayName,
        evaluatedAtUtc: evaluation.evaluatedAtUtc,
        summary: evaluation.summary,
        strengths: evaluation.strengths ?? "",
        improvementAreas: evaluation.improvementAreas ?? "",
        validated: evaluation.validated,
      })),
      documents: normalized.documents.map((document) => ({
        labelKey:
          this.text(document.labelKey) ||
          this.text(document.title) ||
          this.text(document.code),
        status: document.status,
      })),
    };
  }

  private normalize(row: WorkplacePeriodDto): WorkplacePeriodDto {
    const status =
      row?.status === "inProgress" ||
      row?.status === "completed" ||
      row?.status === "incomplete" ||
      row?.status === "cancelled" ||
      row?.status === "archived" ||
      row?.status === "deleted"
        ? row.status
        : "planned";
    return {
      id: this.text(row?.id),
      enrollmentId: this.text(row?.enrollmentId),
      cohortId: this.text(row?.cohortId),
      referentialVersionId: this.text(row?.referentialVersionId),
      periodTypeCode: this.text(row?.periodTypeCode),
      learnerDisplayName: this.text(row?.learnerDisplayName),
      learnerExternalKey: this.optionalText(row?.learnerExternalKey),
      company: this.text(row?.company),
      city: this.text(row?.city),
      tutorName: this.text(row?.tutorName),
      tutorEmail: this.optionalText(row?.tutorEmail),
      tutorPhone: this.optionalText(row?.tutorPhone),
      startDate: this.text(row?.startDate),
      endDate: this.text(row?.endDate),
      plannedHours: this.number(row?.plannedHours),
      completedHours: this.number(row?.completedHours),
      status,
      agreementReceived: Boolean(row?.agreementReceived),
      trainerVisible: Boolean(row?.trainerVisible),
      notes: this.optionalText(row?.notes),
      tutorObservation: this.optionalText(row?.tutorObservation),
      activities: Array.isArray(row?.activities)
        ? row.activities.map((activity) => ({
            id: this.text(activity?.id),
            definitionId: this.text(activity?.definitionId),
            code: this.text(activity?.code),
            title: this.text(activity?.title),
            labelKey: this.optionalText(activity?.labelKey),
            mandatory: Boolean(activity?.mandatory),
            status:
              activity?.status === "done" ||
              activity?.status === "notApplicable"
                ? activity.status
                : "pending",
            comment: this.optionalText(activity?.comment),
          }))
        : [],
      documents: Array.isArray(row?.documents)
        ? row.documents.map((document) => ({
            id: this.text(document?.id),
            requirementId: this.text(document?.requirementId),
            code: this.text(document?.code),
            title: this.text(document?.title),
            labelKey: this.optionalText(document?.labelKey),
            mandatory: Boolean(document?.mandatory),
            status:
              document?.status === "available" ||
              document?.status === "validated"
                ? document.status
                : "missing",
            documentId: this.optionalText(document?.documentId),
          }))
        : [],
      evaluations: Array.isArray(row?.evaluations)
        ? row.evaluations.map((evaluation) => ({
            id: this.text(evaluation?.id),
            kind: this.text(evaluation?.kind),
            evaluatorDisplayName: this.text(evaluation?.evaluatorDisplayName),
            evaluatedAtUtc: this.text(evaluation?.evaluatedAtUtc),
            summary: this.text(evaluation?.summary),
            strengths: this.optionalText(evaluation?.strengths),
            improvementAreas: this.optionalText(evaluation?.improvementAreas),
            validated:
              typeof evaluation?.validated === "boolean"
                ? evaluation.validated
                : null,
          }))
        : [],
    };
  }

  private normalizeLearner(row: CohortLearnerDto): CohortLearnerDto {
    return {
      enrollmentId: this.text(row?.enrollmentId),
      firstName: this.text(row?.firstName),
      lastName: this.text(row?.lastName),
      displayName: this.text(row?.displayName),
      externalKey: this.optionalText(row?.externalKey),
    };
  }

  private displayDate(value: unknown): string {
    const raw = this.text(value);
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }

  private optionalText(value: unknown): string | null {
    const text = this.text(value).trim();
    return text || null;
  }

  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
}
