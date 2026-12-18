import { ccpLabel } from "../../core/models/competency-acquisition";
import { AcquisitionCountsComponent } from "../../shared/ui/acquisition-counts.component";
import { LearnerPerformanceHistoryComponent } from "../session-execution/learner-performance-history.component";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import {
  SkillsApiStoreService,
  type SkillStudentOption,
} from "../../core/api-data/skills-api-store.service";
import { firstValueFrom } from "rxjs";
import { LearningApiService } from "../../core/learning/learning-api.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import type {
  SkillCriterionLevel,
  SkillDefinition,
} from "../../core/models/skills.models";
import { SessionService } from "../../core/session/session.service";
import { ProgressBarComponent } from "../../shared/ui/progress-bar.component";

const EMPTY_STUDENT: SkillStudentOption = {
  id: "",
  firstName: "",
  lastName: "",
};
const EMPTY_DEFINITION: SkillDefinition = {
  definitionId: "",
  code: "",
  titleKey: "",
  criteria: [],
};

@Component({
  selector: "app-skills",
  imports: [LearnerPerformanceHistoryComponent,TranslatePipe, ProgressBarComponent, AcquisitionCountsComponent],
  templateUrl: "./skills.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SkillsComponent {
  private readonly historyAccess = inject(AccessPolicyService);
  readonly canViewPerformanceHistory = computed(()=>this.historyAccess.can("sessions.view") &&
    (this.historyAccess.can("sessions.manage") || this.historyAccess.hasAnyRole("student")));
  readonly ccpLabel = ccpLabel;
  readonly sessionService = inject(SessionService);
  readonly store = inject(SkillsApiStoreService);
  readonly students = this.store.students;
  readonly isStudent = computed(
    () => this.sessionService.role() === "stagiaire",
  );
  private readonly learning = inject(LearningApiService);
  private readonly workspace = inject(WorkspaceContextService);
  readonly canEvaluate = computed(() => !this.isStudent() &&
    (this.sessionService.session()?.permissions ?? []).some(p => ["skills.evaluate", "pedagora.skills.evaluate"].includes(p)));
  readonly evaluating = signal(false);
  readonly evaluationError = signal(false);
  readonly evaluationCriterion = signal("");
  readonly evaluationLevel = signal<SkillCriterionLevel>("in_progress");
  readonly evaluationComment = signal("");
  readonly selectedStudentId = signal("");
  readonly selectedSkill = signal("");

  readonly definitions = computed<SkillDefinition[]>(() =>
    this.store.definitionsFor(this.selectedStudentId()),
  );

  constructor() {
    this.store.refreshContext();
    effect(() => {
      const students = this.students();
      const current = this.selectedStudentId();
      const selected = students.some((student) => student.id === current)
        ? current
        : (students[0]?.id ?? "");
      if (selected !== current) this.selectedStudentId.set(selected);
      this.store.selectStudent(selected);
    });

    effect(() => {
      this.selectedStudentId(); this.selectedSkill(); this.workspace.selection();
      this.evaluationCriterion.set(""); this.evaluationError.set(false);
    });
    effect(() => {
      const definitions = this.definitions();
      if (
        !definitions.some(
          (definition) => definition.code === this.selectedSkill(),
        )
      ) {
        this.selectedSkill.set(definitions[0]?.code ?? "");
      }
    });
  }

  readonly selectedStudent = computed(
    () =>
      this.students().find(
        (student) => student.id === this.selectedStudentId(),
      ) ?? EMPTY_STUDENT,
  );

  readonly selectedDefinition = computed(
    () =>
      this.definitions().find((item) => item.code === this.selectedSkill()) ??
      EMPTY_DEFINITION,
  );

  readonly linkedSessions = computed(() =>
    this.store.linkedSessions(this.selectedStudentId(), this.selectedSkill()),
  );

  beginEvaluation(id: string): void {
    if (!this.canEvaluate() || this.evaluating()) return;
    this.evaluationCriterion.set(id);
    this.evaluationLevel.set(this.selectedDefinition().criteria.find(c => c.definitionId === id)?.level ?? "in_progress");
    this.evaluationComment.set("");
    this.evaluationError.set(false);
  }

  async saveEvaluation(): Promise<void> {
    const enrollment = this.selectedStudentId(), criterion = this.evaluationCriterion();
    if (!this.canEvaluate() || this.evaluating() || !enrollment ||
      !this.selectedDefinition().criteria.some(c => c.definitionId === criterion)) return;
    const context = JSON.stringify([this.workspace.selection(), this.sessionService.session()?.userId]);
    this.evaluating.set(true);
    this.evaluationError.set(false);
    try {
      await firstValueFrom(this.learning.evaluateCompetency(enrollment, criterion, {
        level: this.evaluationLevel(), comment: this.evaluationComment().trim() || null
      }));
      if (context === JSON.stringify([this.workspace.selection(), this.sessionService.session()?.userId])) {
        this.evaluationCriterion.set("");
        this.store.refreshContext();
      }
    } catch { if (context === JSON.stringify([this.workspace.selection(), this.sessionService.session()?.userId])) this.evaluationError.set(true); }
    finally { this.evaluating.set(false); }
  }

  selectSkill(code: string): void {
    this.evaluationCriterion.set("");
    this.selectedSkill.set(code ?? "");
  }

  updateStudent(event: Event): void {
    const value = (event.target as HTMLSelectElement).value ?? "";
    this.evaluationCriterion.set("");
    this.selectedStudentId.set(value);
    this.store.selectStudent(value);
  }

  skillValue(code: string, student = this.selectedStudent()): number {
    return this.store.skillValue(code ?? "", student?.id ?? "");
  }

  criterionLabelKey(level: SkillCriterionLevel): string {
    return `skills.level.${level}`;
  }

  criterionClasses(level: SkillCriterionLevel): string {
    return level === "acquired" ? "bg-emerald-100 text-emerald-900"
      : level === "in_progress" ? "bg-blue-100 text-blue-900"
      : level === "rework" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700";
  }

  cardClasses(code: string): string {
    return code === this.selectedSkill()
      ? "border-[#79aee3] bg-[#eaf4ff] shadow-sm"
      : "border-[#dfe5ec] bg-white shadow-sm hover:border-[#b8cee5]";
  }
}
