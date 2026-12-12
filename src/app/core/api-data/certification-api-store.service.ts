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
import type {
  CertificationCandidate as CertificationCandidateApi,
  CertificationJuryAssignment,
  CertificationExamSession as CertificationExamSessionApi,
  CertificationScheme as CertificationSchemeApi,
} from "../certification/certification.models";
import { CertificationApiService } from "../certification/certification-api.service";
import type {
  CertificationCandidate,
  CertificationScheme,
  CertificationUnitStatus,
  ExamSession,
  ExamSessionStatus,
  ExamStep,
} from "../models/certification.models";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { RealtimeService } from "../realtime/realtime.service";
import { SessionService } from "../session/session.service";
import { StudentProfileApiService } from "../students/student-profile-api.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";
import { StudentApiStoreService } from "./student-api-store.service";

const EMPTY_SCHEME: CertificationScheme = {
  id: "",
  programId: "",
  code: "",
  nameKey: "",
  version: "",
  requiredDocuments: 0,
  units: [],
  steps: [],
  juryCriteria: [],
};

const EMPTY_SESSION: ExamSession = {
  id: "",
  name: "",
  promotionId: "",
  promotionName: "",
  centre: "",
  location: "",
  startDate: "",
  endDate: "",
  status: "preparation",
  candidateIds: [],
  juryIds: [],
  programId: "",
  schemeId: "",
};

@Injectable({ providedIn: "root" })
export class CertificationApiStoreService {
  private readonly api = inject(CertificationApiService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly studentsStore = inject(StudentApiStoreService);
  private readonly studentProfile = inject(StudentProfileApiService);
  private readonly session = inject(SessionService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly realtime = inject(RealtimeService);

  private readonly schemesSignal = signal<CertificationSchemeApi[]>([]);
  private readonly sessionsSignal = signal<CertificationExamSessionApi[]>([]);
  private readonly candidatesSignal = signal<CertificationCandidateApi[]>([]);
  private readonly selectedSessionIdSignal = signal("");
  private readonly selfEnrollmentIdSignal = signal("");
  private readonly sessionJuryAssignmentsSignal = signal<CertificationJuryAssignment[]>([]);
  readonly sessionJuryAssignments = this.sessionJuryAssignmentsSignal.asReadonly();
  readonly sessionJuryLoading = signal(false);
  readonly sessionJuryError = signal(false);
  private juryLoadSequence = 0;
  private contextLoadSequence = 0;
  private candidateLoadSequence = 0;
  // Kept across workspace initialization/reloads for a deep-linked jury dossier.
  private readonly requestedJurySessionIdSignal = signal("");

  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly saving = signal(false);

  readonly scheme = computed<CertificationScheme>(() => {
    const raw = this.currentSchemeApi();
    if (!raw)
      return {
        ...EMPTY_SCHEME,
        programId: this.text(this.workspace.program()?.id),
      };
    return this.mapScheme(raw);
  });

  readonly examSession = computed<ExamSession>(() => {
    const raw = this.currentSessionApi();
    if (!raw) {
      return {
        ...EMPTY_SESSION,
        promotionId: this.text(this.workspace.cohort()?.id),
        promotionName: this.text(this.workspace.cohort()?.name),
        centre: this.text(this.workspace.site()?.name),
        programId: this.text(this.workspace.program()?.id),
        schemeId: this.scheme().id,
      };
    }
    return this.mapSession(raw);
  });

  readonly candidates = computed<CertificationCandidate[]>(() => {
    const scheme = this.scheme();
    const session = this.currentSessionApi();
    return this.candidatesSignal().map((candidate) =>
      this.mapCandidate(candidate, scheme, session),
    );
  });

  readonly jurySessions = computed(() => this.sessionsSignal().map(x => this.mapSession(x)));
  readonly availableSessionIds = computed(() => this.sessionsSignal().map(item => item.id));
  readonly selectedJurySessionId = this.selectedSessionIdSignal.asReadonly();
  readonly selfEnrollmentId = this.selfEnrollmentIdSignal.asReadonly();

  constructor() {
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      // Track authenticated identity even if the new user has the same role and cohort.
      this.sessionIdentityKey();
      const ready = this.workspace.remoteWorkspaceLoaded();
      const cohortApiId = this.text(this.workspace.cohort()?.apiId);
      const referentialVersionId = this.text(
        this.workspace.cohort()?.referentialVersionId,
      );
      this.contextLoadSequence++;
      this.candidateLoadSequence++;
      this.schemesSignal.set([]);
      this.sessionsSignal.set([]);
      this.candidatesSignal.set([]);
      this.selectedSessionIdSignal.set(this.session.role() === "jury" ? this.requestedJurySessionIdSignal() : "");
      this.selfEnrollmentIdSignal.set("");
      this.loadError.set(false);
      this.loading.set(false);
      if (ready && this.session.role() === "jury")
        void this.loadJuryContext();
      else if (ready && cohortApiId)
        void this.loadContext(cohortApiId, referentialVersionId);
    });

    // The certification overview must use the very same per-session API as
    // the session detail. Program-level directory entries are not assignments.
    effect(() => {
      const sessionId = this.selectedSessionIdSignal();
      const cohortId = this.text(this.workspace.cohort()?.apiId);
      const available = this.sessionsSignal().some(item => item.id === sessionId);
      const role = this.session.role();
      const sequence = ++this.juryLoadSequence;
      this.sessionJuryAssignmentsSignal.set([]);
      this.sessionJuryError.set(false);
      this.sessionJuryLoading.set(false);
      if (!sessionId || !cohortId || !available ||
          (role !== "direction" && role !== "secretariat")) return;
      this.sessionJuryLoading.set(true);
      untracked(() => {
        void firstValueFrom(this.api.getJuryAssignments(sessionId))
          .then(assignments => {
            if (sequence !== this.juryLoadSequence) return;
            this.sessionJuryAssignmentsSignal.set(Array.isArray(assignments) ? assignments : []);
          })
          .catch(() => {
            if (sequence !== this.juryLoadSequence) return;
            this.sessionJuryError.set(true);
          })
          .finally(() => {
            if (sequence === this.juryLoadSequence) this.sessionJuryLoading.set(false);
          });
      });
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (!event || !/^pedagora\.certification\./.test(event.typeKey)) return;
      untracked(() => void this.reload(false));
    });
  }

  async reload(notify = true): Promise<boolean> {
    if (this.session.role() === "jury") return this.loadJuryContext(notify);
    const cohortApiId = this.text(this.workspace.cohort()?.apiId);
    const referentialVersionId = this.text(
      this.workspace.cohort()?.referentialVersionId,
    );
    if (!cohortApiId) {
      this.contextLoadSequence++;
      this.candidateLoadSequence++;
      this.schemesSignal.set([]);
      this.sessionsSignal.set([]);
      this.candidatesSignal.set([]);
      this.selectedSessionIdSignal.set("");
      this.selfEnrollmentIdSignal.set("");
      this.loading.set(false);
      return true;
    }
    return this.loadContext(cohortApiId, referentialVersionId, notify);
  }

  async selectSession(sessionId: string): Promise<void> {
    const id = this.text(sessionId);
    if (this.session.role() === "jury") this.requestedJurySessionIdSignal.set(id);
    this.selectedSessionIdSignal.set(id);
    this.candidateLoadSequence++;
    this.candidatesSignal.set([]);
    if (id && this.sessionsSignal().some((item) => this.text(item?.id) === id)) {
      const loaded = this.session.role() === "jury" ? await this.loadMyJuryCandidates(id) : await this.loadCandidates(id, true);
      if (this.selectedSessionIdSignal() === id) this.loadError.set(!loaded);
    }
  }

  /** Pin the deep-link session before asynchronous workspace initialization. */
  async restoreJurySession(sessionId: string): Promise<boolean> {
    const id = this.text(sessionId);
    if (this.session.role() !== "jury" || !id) return false;
    this.requestedJurySessionIdSignal.set(id);
    if (this.selectedSessionIdSignal() !== id) {
      this.selectedSessionIdSignal.set(id);
      this.candidateLoadSequence++;
      this.candidatesSignal.set([]);
    }
    // Workspace initialization will load the pinned session when ready.
    if (!this.workspace.remoteWorkspaceLoaded()) return false;
    if (!this.hasSession(id)) {
      const loaded = await this.loadJuryContext(false);
      return loaded && this.hasSession(id) && this.selectedSessionIdSignal() === id;
    }
    const candidatesLoaded = await this.loadMyJuryCandidates(id);
    return candidatesLoaded && this.hasSession(id) && this.selectedSessionIdSignal() === id;
  }

  /** Checks a real session loaded from the current API context. */
  hasSession(sessionId: string): boolean {
    const id = this.text(sessionId);
    return !!id && this.sessionsSignal().some((item) => item.id === id);
  }

  /** Starts only a planned session, using the persisted response as the UI source of truth. */
  async startExamSession(sessionId: string): Promise<boolean> {
    const id = this.text(sessionId);
    const current = this.sessionsSignal().find((item) => item.id === id);
    const cohortId = this.text(this.workspace.cohort()?.apiId);
    if (
      !id || !cohortId || !current || this.saving() ||
      this.text(current.cohortId) !== cohortId ||
      this.text(current.status).toLowerCase() !== "planned"
    ) return false;

    this.saving.set(true);
    try {
      const response = await firstValueFrom(this.api.startSession(id));
      if (
        this.text(response?.id) !== id ||
        this.text(response?.cohortId) !== cohortId ||
        this.text(response?.status).toLowerCase() !== "inprogress"
      ) {
        throw new Error("CERTIFICATION_START_RESPONSE_INVALID");
      }
      // Never allow a late response from a previous cohort to overwrite the current page.
      if (this.text(this.workspace.cohort()?.apiId) !== cohortId) return true;
      const saved = this.normalizeSession(response);
      this.sessionsSignal.update((sessions) =>
        sessions.map((session) => session.id === id ? saved : session),
      );
      return true;
    } catch (error: unknown) {
      if (this.text(this.workspace.cohort()?.apiId) === cohortId) {
        const response = error as { status?: number } | null;
        const status = response?.status;
        const code = apiErrorCode(error);
        const key = status === 403
          ? "certification.api.startForbidden"
          : status === 409 && code === "CERTIFICATION_JURY_REQUIRED_TO_START"
            ? "certification.api.startJuryRequired"
            : status === 409 && code === "CERTIFICATION_CANDIDATES_REQUIRED_TO_START"
              ? "certification.api.startCandidatesRequired"
              : status === 409 && code === "CERTIFICATION_CANDIDATES_NOT_READY_TO_START"
                ? "certification.api.startCandidatesNotReady"
                : status === 409
                  ? "certification.api.startConflict"
                  : "certification.api.startFailed";
        this.notifications.error(key, `/certification/sessions/${encodeURIComponent(id)}`);
        if (status === 409) void this.reload(false);
      }
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  async saveAssessments(
    candidateId: string,
    levels: Record<string, "satisfactory" | "partial" | "insufficient">,
    comment: string,
    finalize = false,
    auditReason = "",
  ): Promise<boolean> {
    if (this.saving()) return false;
    const candidate = this.candidatesSignal().find(
      (item) => this.text(item?.id) === this.text(candidateId),
    );
    const sessionId = this.text(candidate?.examSessionId);
    const cohortId = this.text(this.workspace.cohort()?.apiId);
    const identity = this.sessionIdentityKey();
    const exam = this.sessionsSignal().find(item => item.id === sessionId);
    if (!candidate || !sessionId || !exam || candidate.eligible !== true
        || this.text(exam.status).toLowerCase() !== "inprogress"
        || ["assessmentsvalidated", "completed", "published"].includes(this.text(candidate.status).toLowerCase())
        || (this.session.role() !== "jury" && !cohortId)
        || sessionId !== this.selectedSessionIdSignal()) {
      this.notifications.error("certification.api.saveFailed", "/certification");
      return false;
    }
    const juryDisplayName = this.currentUserName();
    if (!juryDisplayName) {
      this.notifications.error("certification.api.saveFailed", "/certification");
      return false;
    }
    const knownSteps = new Set((this.currentSchemeApi()?.steps ?? []).map(step => this.text(step?.id)));
    const entries = Object.entries(levels).filter(([id]) => knownSteps.has(id));
    if (!entries.length || Object.keys(levels).length !== entries.length) {
      this.notifications.error("certification.api.saveFailed", "/certification");
      return false;
    }
    if (finalize && (knownSteps.size !== entries.length || entries.some(([, level]) => level === "partial"))) {
      // A partial result is provisional (Pending), not a finalized jury assessment.
      this.notifications.error("certification.api.partialNotFinal", "/certification");
      return false;
    }
    this.saving.set(true);
    try {
      const updated = await firstValueFrom(this.api.saveAssessmentBatch(this.text(candidateId), {
        assessments: entries.map(([stepDefinitionId, level]) => ({
          stepDefinitionId,
          juryDisplayName,
          outcome: level === "satisfactory" ? "Passed" : level === "insufficient" ? "Failed" : "Pending",
          // The grid records qualitative assessments, not a regulatory numeric score.
          score: null,
          comment: this.optionalText(comment),
        })),
        finalize,
        auditReason: auditReason.trim() || undefined,
      }));
      if (this.text(updated?.id) !== this.text(candidateId) || this.text(updated?.examSessionId) !== sessionId)
        throw new Error("CERTIFICATION_BATCH_RESPONSE_INVALID");
      // Late responses must never overwrite a different workspace/session.
      if (identity !== this.sessionIdentityKey()
          || (this.session.role() !== "jury" && this.text(this.workspace.cohort()?.apiId) !== cohortId)
          || this.selectedSessionIdSignal() !== sessionId) return false;
      this.replaceCandidate(this.normalizeCandidate(updated));
      // The API response is authoritative, even if reloading the list subsequently fails.
      if (this.session.role() === "jury") await this.loadMyJuryCandidates(sessionId);
      else await this.loadCandidates(sessionId, false, true);
      return identity === this.sessionIdentityKey() && this.selectedSessionIdSignal() === sessionId;
    } catch (error: unknown) {
      if (identity === this.sessionIdentityKey() && this.selectedSessionIdSignal() === sessionId &&
          (this.session.role() === "jury" || this.text(this.workspace.cohort()?.apiId) === cohortId)) {
        const status = (error as { status?: number } | null)?.status;
        if (status === 401 || status === 403 || status === 404) {
          this.candidateLoadSequence++;
          this.candidatesSignal.set([]);
          this.loadError.set(true);
        }
        this.notifications.error(
          apiErrorCode(error) === "AUDIT_REASON_REQUIRED" ? "audit.ui.reasonRequired" : apiErrorCode(error) === "AUDIT_REASON_TOO_LONG" ? "audit.ui.reasonTooLong" : status === 409 ? "certification.api.saveConflict" : "certification.api.saveFailed",
          this.session.role() === "jury" ? "/jury" : "/certification",
        );
      }
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  levelForAssessment(
    outcome: string,
  ): "satisfactory" | "partial" | "insufficient" {
    const normalized = this.text(outcome).toLowerCase();
    if (normalized === "passed") return "satisfactory";
    if (normalized === "failed" || normalized === "absent")
      return "insufficient";
    return "partial";
  }

  rawCandidate(candidateId: string): CertificationCandidateApi | null {
    return (
      this.candidatesSignal().find(
        (item) => this.text(item?.id) === this.text(candidateId),
      ) ?? null
    );
  }

  private async loadJuryContext(notify = true): Promise<boolean> {
    const seq = ++this.contextLoadSequence;
    ++this.candidateLoadSequence;
    const identity = this.sessionIdentityKey();
    this.loading.set(true);
    try {
      const [sessions, schemes] = await Promise.all([
        firstValueFrom(this.api.getMyJurySessions()),
        firstValueFrom(this.api.getMyJurySchemes()),
      ]);
      if (seq !== this.contextLoadSequence ||
          identity !== this.sessionIdentityKey()) return false;
      this.sessionsSignal.set((sessions ?? []).map(x => this.normalizeSession(x)));
      this.schemesSignal.set((schemes ?? []).map(x => this.normalizeScheme(x)));
      const requested = this.requestedJurySessionIdSignal();
      const last = requested || this.selectedSessionIdSignal();
      // An explicit deep link must never fall back to an unrelated session.
      const selected = this.sessionsSignal().some(x => x.id === last)
        ? last : (last ? "" : (this.sessionsSignal()[0]?.id ?? ""));
      if (this.selectedSessionIdSignal() !== selected) this.candidatesSignal.set([]);
      this.selectedSessionIdSignal.set(selected);
      const candidatesLoaded = await this.loadMyJuryCandidates(selected);
      if (seq !== this.contextLoadSequence || identity !== this.sessionIdentityKey()) return false;
      this.loadError.set(!candidatesLoaded);
      return candidatesLoaded;
    } catch {
      if (seq !== this.contextLoadSequence ||
          identity !== this.sessionIdentityKey()) return false;
      // Do not retain candidate dossiers or schemes after a failed authorization/read.
      ++this.candidateLoadSequence;
      this.sessionsSignal.set([]);
      this.schemesSignal.set([]);
      this.candidatesSignal.set([]);
      this.selectedSessionIdSignal.set("");
      this.loadError.set(true);
      if (notify) this.notifications.error("certification.api.loadFailed", "/jury");
      return false;
    } finally {
      if (seq === this.contextLoadSequence) this.loading.set(false);
    }
  }

  private async loadMyJuryCandidates(sessionId: string): Promise<boolean> {
    const seq = ++this.candidateLoadSequence;
    if (!sessionId) { this.candidatesSignal.set([]); return true; }
    const identity = this.sessionIdentityKey();
    try {
      const items = await firstValueFrom(this.api.getMyJuryCandidates(sessionId));
      if (seq !== this.candidateLoadSequence || this.selectedSessionIdSignal() !== sessionId ||
          identity !== this.sessionIdentityKey()) return false;
      this.candidatesSignal.set((items ?? []).filter(x => x.examSessionId === sessionId).map(x => this.normalizeCandidate(x)));
      return true;
    } catch {
      if (seq === this.candidateLoadSequence && identity === this.sessionIdentityKey() &&
          this.selectedSessionIdSignal() === sessionId) {
        this.candidatesSignal.set([]);
        this.notifications.error("certification.api.candidatesLoadFailed", "/jury");
      }
      return false;
    }
  }

  private async loadContext(
    cohortApiId: string,
    referentialVersionId: string,
    notify = true,
  ): Promise<boolean> {
    const sequence = ++this.contextLoadSequence;
    const identity = this.sessionIdentityKey();
    const isCurrent = () => sequence === this.contextLoadSequence && identity === this.sessionIdentityKey() &&
      this.text(this.workspace.cohort()?.apiId) === cohortApiId &&
      this.text(this.workspace.cohort()?.referentialVersionId) === referentialVersionId;
    this.loading.set(true);
    let ok = true;
    try {
      const [schemes, sessions] = await Promise.all([
        firstValueFrom(this.api.getSchemes(referentialVersionId || undefined)),
        firstValueFrom(this.api.getSessions(cohortApiId)),
      ]);
      if (!isCurrent()) return false;
      this.schemesSignal.set(
        (Array.isArray(schemes) ? schemes : []).map((item) =>
          this.normalizeScheme(item),
        ),
      );
      this.sessionsSignal.set(
        (Array.isArray(sessions) ? sessions : []).map((item) =>
          this.normalizeSession(item),
        ),
      );
      const current = this.text(this.selectedSessionIdSignal());
      const publishedForStudent = this.session.role() === "stagiaire"
        ? this.sessionsSignal().find(item => this.text(item.status).toLowerCase() === "published")?.id
        : undefined;
      const selected = this.sessionsSignal().some((item) => item.id === current)
        ? current
        : this.text(publishedForStudent ?? this.sessionsSignal()[0]?.id);
      if (this.selectedSessionIdSignal() !== selected) this.candidatesSignal.set([]);
      this.selectedSessionIdSignal.set(selected);
      const candidatesLoaded = await this.loadCandidates(selected, notify);
      if (!isCurrent()) return false;
      const selfLoaded = this.session.role() !== "stagiaire" || await this.loadSelfEnrollment(cohortApiId, sequence);
      if (!isCurrent()) return false;
      ok = candidatesLoaded && selfLoaded;
      this.loadError.set(!ok);
    } catch {
      if (!isCurrent()) return false;
      ok = false;
      this.schemesSignal.set([]);
      this.sessionsSignal.set([]);
      this.candidatesSignal.set([]);
      this.loadError.set(true);
      if (notify)
        this.notifications.error(
          "certification.api.loadFailed",
          "/certification",
        );
    } finally {
      if (sequence === this.contextLoadSequence) this.loading.set(false);
    }
    return ok;
  }

  private async loadCandidates(
    sessionId: string,
    notify: boolean,
    preserveOnError = false,
  ): Promise<boolean> {
    const sequence = ++this.candidateLoadSequence;
    const cohortId = this.text(this.workspace.cohort()?.apiId);
    const identity = this.sessionIdentityKey();
    const isCurrent = () => sequence === this.candidateLoadSequence && identity === this.sessionIdentityKey() &&
      this.text(this.workspace.cohort()?.apiId) === cohortId &&
      this.selectedSessionIdSignal() === sessionId;
    if (!sessionId) {
      this.candidatesSignal.set([]);
      return true;
    }
    try {
      const candidates = await firstValueFrom(
        this.api.getCandidates(sessionId),
      );
      if (!isCurrent()) return false;
      this.candidatesSignal.set(
        (Array.isArray(candidates) ? candidates : []).filter(item => item.examSessionId === sessionId).map((item) =>
          this.normalizeCandidate(item),
        ),
      );
      return true;
    } catch (error: unknown) {
      if (!isCurrent()) return false;
      const status = (error as { status?: number } | null)?.status;
      if (!preserveOnError || status === 401 || status === 403 || status === 404) this.candidatesSignal.set([]);
      if (preserveOnError)
        this.notifications.error("certification.api.refreshFailed", "/certification");
      if (notify)
        this.notifications.error(
          "certification.api.candidatesLoadFailed",
          "/certification",
        );
      return false;
    }
  }

  private async loadSelfEnrollment(cohortId: string, sequence: number): Promise<boolean> {
    const isCurrent = () => sequence === this.contextLoadSequence && this.text(this.workspace.cohort()?.apiId) === cohortId;
    try {
      const self = await firstValueFrom(this.studentProfile.self());
      if (!isCurrent()) return false;
      this.selfEnrollmentIdSignal.set(this.text(self?.enrollmentId));
      return Boolean(this.selfEnrollmentIdSignal());
    } catch {
      if (!isCurrent()) return false;
      this.selfEnrollmentIdSignal.set("");
      this.notifications.error(
        "certification.api.loadFailed",
        "/certification",
      );
      return false;
    }
  }

  private currentSchemeApi(): CertificationSchemeApi | null {
    const session = this.currentSessionApi();
    if (session) return this.schemesSignal().find(item => item.id === session.schemeId) ?? null;
    if (this.session.role() === "jury") return null;
    return this.schemesSignal().find(item => this.text(item.status).toLowerCase() === "published") ?? null;
  }

  private currentSessionApi(): CertificationExamSessionApi | null {
    const selected = this.selectedSessionIdSignal();
    // A selected ID must never resolve to a different session while the
    // matching API context is still loading (or after its removal).
    if (selected) return this.sessionsSignal().find(item => item.id === selected) ?? null;
    if (this.session.role() === "jury") return null;
    return this.sessionsSignal()[0] ?? null;
  }

  private mapScheme(raw: CertificationSchemeApi): CertificationScheme {
    const units = (raw.units ?? []).map((unit) => ({
      id: this.text(unit?.id),
      labelKey: this.text(unit?.title),
      shortLabel: this.text(unit?.code),
    }));
    const steps = (raw.steps ?? []).map((step) => ({
      id: this.text(step?.id),
      labelKey: this.text(step?.title),
      duration: this.formatMinutes(this.number(step?.durationMinutes)),
    }));
    return {
      id: this.text(raw?.id),
      programId: this.text(this.workspace.program()?.id),
      code: this.text(raw?.code),
      nameKey: this.text(raw?.name),
      version: this.schemeVersion(raw),
      requiredDocuments: 0,
      units,
      steps,
      juryCriteria: (raw.steps ?? []).map((step) => ({
        id: this.text(step?.id),
        labelKey: this.text(step?.title),
      })),
    };
  }

  private mapSession(raw: CertificationExamSessionApi): ExamSession {
    return {
      id: this.text(raw?.id),
      name: this.text(raw?.title),
      promotionId: this.text(this.workspace.cohort()?.id),
      promotionName: this.text(this.workspace.cohort()?.name),
      centre: this.text(this.workspace.site()?.name),
      location: this.text(raw?.venue),
      startDate: this.displayDate(raw?.startsAtUtc),
      endDate: this.displayDate(raw?.endsAtUtc),
      status: this.sessionStatus(raw?.status),
      candidateIds: this.candidatesSignal()
        .filter(candidate => candidate.examSessionId === raw.id)
        .map((candidate) => this.text(candidate?.id))
        .filter(Boolean),
      juryIds: this.text(raw?.id) === this.selectedSessionIdSignal()
        ? this.sessionJuryAssignmentsSignal().map(member => member.id)
        : [],
      programId: this.text(this.workspace.program()?.id),
      schemeId: this.text(raw?.schemeId),
    };
  }

  private mapCandidate(
    raw: CertificationCandidateApi,
    scheme: CertificationScheme,
    session: CertificationExamSessionApi | null,
  ): CertificationCandidate {
    const student = this.studentsStore
      .students()
      .find(
        (item) =>
          this.text(item?.enrollmentId) === this.text(raw?.enrollmentId),
      );
    const rawScheme = this.currentSchemeApi();
    const unitStatuses = (rawScheme?.units ?? []).map((unit) => ({
      unitId: this.text(unit?.id),
      status: this.unitStatus(raw, this.text(unit?.id), rawScheme),
    }));
    const first = unitStatuses[0]?.status ?? "pending";
    const second = unitStatuses[1]?.status ?? "pending";
    const assessmentByStep = new Map(
      (raw.assessments ?? []).map((assessment) => [
        this.text(assessment?.stepDefinitionId),
        assessment,
      ]),
    );
    const steps: ExamStep[] = (rawScheme?.steps ?? []).map((step) => {
      const assessment = assessmentByStep.get(this.text(step?.id));
      return {
        id: this.text(step?.id),
        labelKey: this.text(step?.title),
        duration: this.formatMinutes(this.number(step?.durationMinutes)),
        status: assessment && this.text(assessment.outcome).toLowerCase() !== "pending" ? "done" : "planned",
        date: assessment
          ? this.displayDate(assessment.recordedAtUtc)
          : this.displayDate(session?.startsAtUtc),
        time: assessment
          ? this.displayTime(assessment.recordedAtUtc)
          : this.displayTime(session?.startsAtUtc),
      };
    });

    return {
      id: this.text(raw?.id),
      studentId: this.text(student?.id),
      firstName: this.text(raw?.firstName) || this.text(student?.firstName),
      lastName: this.text(raw?.lastName) || this.text(student?.lastName),
      candidateNumber: this.text(raw?.candidateNumber),
      promotionId: this.text(this.workspace.cohort()?.id),
      ready: raw?.eligible === true,
      missingKeys: [],
      completedHours: this.number(student?.completedHours),
      plannedHours: 0,
      documentsReady: 0,
      documentsTotal: 0,
      ccp1: first,
      ccp2: second,
      result: this.session.role() === "stagiaire" && this.text(session?.status).toLowerCase() !== "published"
        ? "pending" : this.result(raw?.decision),
      published: this.text(session?.status).toLowerCase() === "published",
      examTime: this.displayTime(session?.startsAtUtc),
      steps,
      programId: this.text(this.workspace.program()?.id),
      schemeId: scheme.id,
      unitStatuses,
    };
  }

  private unitStatus(
    candidate: CertificationCandidateApi,
    unitId: string,
    scheme: CertificationSchemeApi | null,
  ): CertificationUnitStatus {
    const stepIds = (scheme?.steps ?? [])
      .filter((step) => this.text(step?.unitId) === unitId)
      .map((step) => this.text(step?.id));
    if (!stepIds.length) return "pending";
    const assessments = (candidate.assessments ?? []).filter((assessment) =>
      stepIds.includes(this.text(assessment?.stepDefinitionId)),
    );
    if (!assessments.length) return "pending";
    if (
      assessments.some((assessment) =>
        ["failed", "absent"].includes(
          this.text(assessment?.outcome).toLowerCase(),
        ),
      )
    )
      return "not_validated";
    if (
      assessments.length === stepIds.length &&
      assessments.every(
        (assessment) =>
          this.text(assessment?.outcome).toLowerCase() === "passed",
      )
    )
      return "validated";
    return "pending";
  }

  private replaceCandidate(candidate: CertificationCandidateApi): void {
    this.candidatesSignal.update((items) =>
      items.map((item) => item.id === candidate.id ? {
        ...candidate,
        // Mutation DTOs do not include the joined directory fields.
        firstName: candidate.firstName || item.firstName,
        lastName: candidate.lastName || item.lastName,
        candidateNumber: candidate.candidateNumber || item.candidateNumber,
      } : item),
    );
  }

  private normalizeScheme(raw: CertificationSchemeApi): CertificationSchemeApi {
    return {
      id: this.text(raw?.id),
      referentialVersionId: this.text(raw?.referentialVersionId),
      code: this.text(raw?.code),
      name: this.text(raw?.name),
      status: this.text(raw?.status),
      effectiveFrom: this.optionalText(raw?.effectiveFrom),
      effectiveTo: this.optionalText(raw?.effectiveTo),
      units: Array.isArray(raw?.units) ? raw.units : [],
      steps: Array.isArray(raw?.steps) ? raw.steps : [],
    };
  }

  private normalizeSession(
    raw: CertificationExamSessionApi,
  ): CertificationExamSessionApi {
    return {
      id: this.text(raw?.id),
      organizationId: this.text(raw?.organizationId),
      siteId: this.text(raw?.siteId),
      cohortId: this.text(raw?.cohortId),
      schemeId: this.text(raw?.schemeId),
      title: this.text(raw?.title),
      startsAtUtc: this.text(raw?.startsAtUtc),
      endsAtUtc: this.text(raw?.endsAtUtc),
      venue: this.optionalText(raw?.venue),
      status: this.text(raw?.status),
    };
  }

  private normalizeCandidate(
    raw: CertificationCandidateApi,
  ): CertificationCandidateApi {
    return {
      id: this.text(raw?.id),
      examSessionId: this.text(raw?.examSessionId),
      enrollmentId: this.text(raw?.enrollmentId),
      firstName: this.text(raw?.firstName),
      lastName: this.text(raw?.lastName),
      candidateNumber: this.text(raw?.candidateNumber),
      status: this.text(raw?.status),
      eligible: typeof raw?.eligible === "boolean" ? raw.eligible : null,
      decision: this.text(raw?.decision),
      decisionComment: this.optionalText(raw?.decisionComment),
      decisionAtUtc: this.optionalText(raw?.decisionAtUtc),
      assessments: Array.isArray(raw?.assessments)
        ? raw.assessments.map((item) => ({
            id: this.text(item?.id),
            stepDefinitionId: this.text(item?.stepDefinitionId),
            juryDisplayName: this.text(item?.juryDisplayName),
            outcome: this.text(item?.outcome),
            score: typeof item?.score === "number" ? item.score : null,
            comment: this.optionalText(item?.comment),
            recordedAtUtc: this.text(item?.recordedAtUtc),
          }))
        : [],
    };
  }

  private sessionStatus(value: unknown): ExamSessionStatus {
    switch (this.text(value).toLowerCase()) {
      case "planned":
        return "ready";
      case "inprogress":
        return "running";
      case "completed":
        return "deliberation";
      case "published":
        return "published";
      case "cancelled":
        return "closed";
      default:
        return "preparation";
    }
  }

  private result(value: unknown): CertificationCandidate["result"] {
    const normalized = this.text(value).toLowerCase();
    if (
      normalized === "obtained" ||
      normalized === "partial" ||
      normalized === "failed" ||
      normalized === "absent"
    )
      return normalized;
    return "pending";
  }

  private schemeVersion(raw: CertificationSchemeApi): string {
    const effective = this.text(raw?.effectiveFrom);
    if (/^\d{4}/.test(effective)) return effective.slice(0, 4);
    const codeYear = this.text(raw?.code).match(/(20\d{2})/);
    return codeYear?.[1] ?? "";
  }

  private displayDate(value: unknown): string {
    const date = new Date(this.text(value));
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(date);
  }

  private displayTime(value: unknown): string {
    const date = new Date(this.text(value));
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  }

  private formatMinutes(value: number): string {
    if (value <= 0) return "0 min";
    const hours = Math.floor(value / 60);
    const minutes = value % 60;
    if (!hours) return `${minutes} min`;
    return minutes
      ? `${hours} h ${String(minutes).padStart(2, "0")}`
      : `${hours} h`;
  }

  private sessionIdentityKey(): string {
    const user = this.session.session();
    return JSON.stringify([this.text(user?.organizationId), this.text(user?.userId)]);
  }

  private currentUserName(): string {
    const user = this.session.session();
    return (
      `${this.text(user?.firstName)} ${this.text(user?.lastName)}`.trim() ||
      this.text(user?.email) ||
      this.text(user?.userId)
    );
  }

  private optionalText(value: unknown): string | null {
    const text = this.text(value).trim();
    return text || null;
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }
  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
}
