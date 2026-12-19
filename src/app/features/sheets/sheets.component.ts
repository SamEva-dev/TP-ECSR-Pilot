import { canEvaluateLearnerTopic } from "../../core/models/topic-followup";
import { TopicFollowupSummaryComponent } from "../../shared/ui/topic-followup-summary.component";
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
import { SheetsApiStoreService } from "../../core/api-data/sheets-api-store.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";
import {
  ALL_SHEET_STATUSES,
  type SheetStatus,
} from "../../core/models/sheets.models";
import { SessionService } from "../../core/session/session.service";
import { DocumentaryTopicMapComponent } from "../../shared/documentary/documentary-topic-map.component";
import { DocumentaryTopicBadgeComponent } from "../../shared/documentary/documentary-topic-badge.component";
import { defaultDocumentaryFilters, filterAndSortDocumentaryTopics, sheetProgressIcon } from "../../shared/documentary/documentary-topic-filters";
import type { DocumentaryTopicRow } from "../../core/models/documentary-classification.models";
import { EvaluateSheetDrawerComponent } from "./evaluate-sheet-drawer/evaluate-sheet-drawer.component";

@Component({
  selector: "app-sheets",
  imports: [LearnerPerformanceHistoryComponent,TranslatePipe, EvaluateSheetDrawerComponent, TopicFollowupSummaryComponent, DocumentaryTopicMapComponent, DocumentaryTopicBadgeComponent],
  templateUrl: "./sheets.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SheetsComponent {
  private readonly historyAccess = inject(AccessPolicyService);
  readonly canViewPerformanceHistory = computed(()=>this.historyAccess.can("sessions.view") &&
    (this.historyAccess.can("sessions.manage") || this.historyAccess.hasAnyRole("student")));
  readonly sessionService = inject(SessionService);
  readonly store = inject(SheetsApiStoreService);
  private readonly translate = inject(TranslateService);

  readonly students = this.store.students;
  readonly statuses = ALL_SHEET_STATUSES;
  readonly query = signal("");
  readonly documentaryFilters = signal(defaultDocumentaryFilters());
  readonly statusFilter = signal<"all" | SheetStatus>("all");
  readonly selectedStudentId = signal("");
  readonly evaluationOpen = signal(false);
  readonly evaluationTopicId = signal("");
  readonly preparationTopicId = signal("");
  readonly preparationContent = signal("");
  readonly preparationSaving = signal(false);
  readonly preparationTopic = computed(() => this.store.dataAvailable() && this.selectedStudentId() === this.store.selectedEnrollmentId() ? this.allSheets().find(item => item.topicId === this.preparationTopicId()) : undefined);
  readonly preparationEditable = computed(() => this.isStudent() &&
    ["not_started", "in_progress", "rework"].includes(this.preparationTopic()?.status ?? ""));
  readonly sheetTotal = this.store.sheetTotal;

  constructor() {
    this.store.retryRoster();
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
      this.selectedStudentId();
      this.store.selectedCohortId();
      this.documentaryFilters.set(defaultDocumentaryFilters());
      this.closePreparation();
      this.closeEvaluation();
      this.preparationContent.set("");
    });
  }

  readonly selectedStudent = computed(() =>
    this.store.studentSummary(this.selectedStudentId()),
  );

  readonly allSheets = this.store.sheets;

  readonly filteredSheets = computed(() => {
    const q = this.query().trim().toLocaleLowerCase("fr");
    const status = this.statusFilter();
    const matches = this.allSheets().filter((sheet) => {
      const translatedTitle = this.translate
        .instant(sheet.titleKey)
        .toLocaleLowerCase("fr");
      const matchesQuery =
        !q || translatedTitle.includes(q) || String(sheet.number) === q;
      const matchesStatus = status === "all" || sheet.status === status;
      return matchesQuery && matchesStatus;
    });
    return filterAndSortDocumentaryTopics(matches, this.documentaryFilters());
  });

  readonly documentaryRows = computed<DocumentaryTopicRow[]>(() => this.allSheets().map(sheet => ({
    id: sheet.topicId, number: sheet.number, title: this.translate.instant(sheet.titleKey),
    documentaryClassification: sheet.documentaryClassification,
    progressLabelKey: this.statusLabelKey(sheet.status), progressIcon: sheetProgressIcon(sheet.status),
  })));
  readonly documentaryMatchingIds = computed(() => new Set(this.filteredSheets().map(sheet => sheet.topicId)));

  readonly reworkCount = computed(() => this.store.reworkCount());
  readonly preparedProgress = computed(() => {
    const total = this.sheetTotal();
    return total > 0
      ? (this.selectedStudent().preparedSheets / total) * 100
      : 0;
  });

  readonly counts = computed<Record<SheetStatus, number>>(() => {
    const rows = this.allSheets();
    return {
      not_started: rows.filter((sheet) => sheet.status === "not_started")
        .length,
      in_progress: rows.filter((sheet) => sheet.status === "in_progress")
        .length,
      ready: rows.filter((sheet) => sheet.status === "ready").length,
      presented: rows.filter((sheet) => sheet.status === "presented").length,
      validated: rows.filter((sheet) => sheet.status === "validated").length,
      rework: rows.filter((sheet) => sheet.status === "rework").length,
    };
  });

  readonly isStudent = computed(
    () => this.sessionService.role() === "stagiaire",
  );
  readonly canEvaluate = computed(() => {
    return canEvaluateLearnerTopic(this.sessionService.role(), this.sessionService.session()?.permissions ?? []);
  });

  updateQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value ?? "");
  }

  updateStatus(event: Event): void {
    this.statusFilter.set(
      ((event.target as HTMLSelectElement).value || "all") as
        "all" | SheetStatus,
    );
  }

  updateStudent(event: Event): void {
    const value = (event.target as HTMLSelectElement).value ?? "";
    this.selectedStudentId.set(value);
    this.store.selectStudent(value);
  }

  formatDate(value?: string): string {
    const raw = value ?? "";
    if (!raw) return "";
    const [year, month, day] = raw.split("-");
    return year && month && day ? `${day}/${month}/${year}` : "";
  }

  statusLabelKey(status: SheetStatus): string {
    return `sheets.status.${status}`;
  }

  statusClasses(status: SheetStatus): string {
    switch (status) {
      case "validated":
        return "bg-[#d8f8df] text-[#18a547]";
      case "rework":
        return "bg-[#ffe1df] text-[#f04438]";
      case "in_progress":
        return "bg-[#fff0c9] text-[#8b5e00]";
      case "ready":
        return "bg-[#2b66a4] text-white";
      case "presented":
        return "bg-[#e5f2ff] text-[#2a64a2]";
      default:
        return "bg-[#f0f3f7] text-[#687589]";
    }
  }

  openPreparation(topicId: string): void {
    const topic = this.allSheets().find(item => item.topicId === topicId);
    if (!topic || !this.store.dataAvailable()) return;
    this.preparationTopicId.set(topicId);
    this.preparationContent.set(topic.preparationContent);
  }

  closePreparation(): void {
    this.preparationTopicId.set("");
  }

  updatePreparation(event: Event): void {
    this.preparationContent.set((event.target as HTMLTextAreaElement).value);
  }

  async savePreparation(submit: boolean): Promise<void> {
    const topicId = this.preparationTopicId();
    if (!topicId || !this.preparationEditable() || this.preparationSaving()) return;
    this.preparationSaving.set(true);
    try {
      if (await this.store.savePreparation(topicId, this.preparationContent(), submit)) this.closePreparation();
    } finally { this.preparationSaving.set(false); }
  }

  openEvaluation(topicId = ""): void {
    if (!this.canEvaluate() || !this.store.dataAvailable() || this.store.loading() || this.store.loadError() || !this.students().length || this.store.topicsLoading() || this.store.topicsError() || !this.sheetTotal()) return;
    if (topicId && !this.allSheets().some(sheet => sheet.topicId === topicId)) return;
    this.closePreparation();
    this.evaluationTopicId.set(topicId);
    this.evaluationOpen.set(true);
  }

  closeEvaluation(): void {
    this.evaluationOpen.set(false);
    this.evaluationTopicId.set("");
  }
}
