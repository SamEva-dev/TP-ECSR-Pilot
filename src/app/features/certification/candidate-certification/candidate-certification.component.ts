import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { FormsModule } from "@angular/forms";
import { CertificationApiStoreService } from "../../../core/api-data/certification-api-store.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import type {
  CertificationCandidate,
  CertificationUnitStatus,
} from "../../../core/models/certification.models";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { ProgressBarComponent } from "../../../shared/ui/progress-bar.component";

type JuryLevel = "satisfactory" | "partial" | "insufficient";

const EMPTY_CANDIDATE: CertificationCandidate = {
  id: "",
  studentId: "",
  firstName: "",
  lastName: "",
  candidateNumber: "",
  promotionId: "",
  ready: false,
  missingKeys: [],
  completedHours: 0,
  plannedHours: 0,
  documentsReady: 0,
  documentsTotal: 0,
  ccp1: "pending",
  ccp2: "pending",
  result: "pending",
  published: false,
  examTime: "",
  steps: [],
  programId: "",
  schemeId: "",
  unitStatuses: [],
};

@Component({
  selector: "app-candidate-certification",
  imports: [RouterLink, FormsModule, TranslatePipe, ProgressBarComponent],
  templateUrl: "./candidate-certification.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CandidateCertificationComponent {
  private readonly route = inject(ActivatedRoute);
  readonly sessionService = inject(SessionService);
  readonly store = inject(CertificationApiStoreService);
  readonly workspace = inject(WorkspaceContextService);
  readonly scheme = this.store.scheme;
  readonly program = this.workspace.program;
  readonly exam = this.store.examSession;

  private readonly requestedJurySessionId = this.route.snapshot.queryParamMap.get("sessionId") ?? "";
  readonly juryContextReady = computed(() =>
    !this.isJury() || (!!this.requestedJurySessionId &&
      this.store.hasSession(this.requestedJurySessionId) &&
      this.store.selectedJurySessionId() === this.requestedJurySessionId)
  );

  private readonly requestedCandidateId =
    this.route.snapshot.paramMap.get("id") ?? "";

  readonly candidate = computed<CertificationCandidate>(() => {
    const candidates = this.store.candidates();
    if (this.sessionService.role() === "stagiaire") {
      const enrollmentId = this.store.selfEnrollmentId();
      if (!enrollmentId) return EMPTY_CANDIDATE;
      return (
        candidates.find(
          (item) =>
            this.store.rawCandidate(item.id)?.enrollmentId === enrollmentId,
        ) ?? EMPTY_CANDIDATE
      );
    }
    // Never display or edit a dossier while a different jury session is active.
    if (!this.requestedCandidateId ||
        (this.isJury() && (!this.juryContextReady() || !this.requestedJurySessionId ||
          this.store.selectedJurySessionId() !== this.requestedJurySessionId))) return EMPTY_CANDIDATE;
    return (
      candidates.find(
        (item) =>
          item.id === this.requestedCandidateId ||
          item.studentId === this.requestedCandidateId,
      ) ?? EMPTY_CANDIDATE
    );
  });

  readonly isJury = computed(() => this.sessionService.role() === "jury");
  readonly readiness = computed(() => {
    const candidate = this.candidate();
    if (candidate.plannedHours <= 0) return 0;
    return Math.round(
      (candidate.completedHours / candidate.plannedHours) * 100,
    );
  });
  readonly evaluationSaved = signal(false);
  readonly evaluationError = signal<"" | "missingCriteria" | "missingCandidate" | "saveFailed">("");
  readonly juryLevels = signal<Record<string, JuryLevel>>({});
  readonly evaluationLocked = computed(() => {
    const status = (this.store.rawCandidate(this.candidate().id)?.status ?? "").toLowerCase();
    return status === "assessmentsvalidated" || status === "completed" || status === "published";
  });
  readonly evaluationAvailable = computed(() => this.isJury() && this.juryContextReady()
    && this.candidate().ready && this.exam().status === "running" && !!this.scheme().id
    && !this.evaluationLocked() && !this.store.loading() && !this.store.loadError());
  juryNotes = "";
  auditReason = "";

  constructor() {
    if (this.sessionService.role() === "jury") {
      // A candidate URL must determine the session after F5. No first-session fallback.
      void this.store.restoreJurySession(this.requestedJurySessionId);
    }
    effect(
      () => {
        const candidate = this.candidate();
        const raw = this.store.rawCandidate(candidate.id);
        const levels: Record<string, JuryLevel> = {};
        for (const assessment of raw?.assessments ?? []) {
          const stepId = assessment.stepDefinitionId ?? "";
          if (stepId) {
            const outcome = (assessment.outcome ?? "").toLowerCase();
            // Pending is a draft, never a final decision or an unrecorded criterion.
            if (["passed", "failed", "absent", "pending"].includes(outcome))
              levels[stepId] = this.store.levelForAssessment(assessment.outcome ?? "");
          }
        }
        this.juryLevels.set(levels);
        this.auditReason = "";
        this.juryNotes =
          raw?.assessments?.find((assessment) => Boolean(assessment.comment))
            ?.comment ?? "";
      },
      { allowSignalWrites: true },
    );
  }

  setLevel(id: string, level: JuryLevel): void {
    if (!this.evaluationAvailable() || this.store.saving()) return;
    this.juryLevels.update((value) => ({ ...value, [id ?? ""]: level }));
    this.evaluationSaved.set(false);
    this.evaluationError.set("");
  }

  selected(id: string, level: JuryLevel): boolean {
    return this.juryLevels()[id ?? ""] === level;
  }

  async saveDraft(): Promise<void> {
    const candidate = this.candidate();
    if (!candidate.id || this.store.saving() || !this.evaluationAvailable()) return;
    this.evaluationError.set("");
    const saved = await this.store.saveAssessments(
      candidate.id,
      this.juryLevels(),
      this.juryNotes ?? "",
      false, this.auditReason,
    );
    this.evaluationSaved.set(saved);
    if (!saved) this.evaluationError.set("saveFailed");
  }

  async validateEvaluation(): Promise<void> {
    const candidate = this.candidate();
    if (this.store.saving() || !this.evaluationAvailable()) return;
    this.evaluationError.set("");
    if (!candidate.id) { this.evaluationError.set("missingCandidate"); return; }
    const criteria = this.scheme().juryCriteria;
    if (
      !criteria.length ||
      !criteria.every((criterion) => Boolean(this.juryLevels()[criterion.id]))
    ) {
      this.evaluationError.set("missingCriteria");
      return;
    }
    const saved = await this.store.saveAssessments(
      candidate.id,
      this.juryLevels(),
      this.juryNotes ?? "",
      true, this.auditReason,
    );
    this.evaluationSaved.set(saved);
    if (!saved) this.evaluationError.set("saveFailed");
  }

  unitStatus(unitId: string): CertificationUnitStatus {
    return (
      this.candidate().unitStatuses?.find((item) => item.unitId === unitId)
        ?.status ?? "pending"
    );
  }

  statusClasses(status: string): string {
    return status === "done" || status === "validated"
      ? "bg-[#d8f8df] text-[#18a547]"
      : status === "not_validated"
        ? "bg-[#ffe1df] text-[#f22b2b]"
        : "bg-[#fff0c9] text-[#8b5e00]";
  }
}
