import { openSheetNativeDialog } from "../../shared/ui/sheet-native-dialog";
import { canEvaluateLearnerTopic, sheetDrawerInScope } from "../../core/models/topic-followup";
import { TopicFollowupSummaryComponent } from "../../shared/ui/topic-followup-summary.component";
import { LearnerPerformanceHistoryComponent } from "../session-execution/learner-performance-history.component";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  ViewChild,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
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
  providers: [SheetsApiStoreService],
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

  readonly lockedEnrollmentId = input("");
  readonly lockedCohortId = input("");
  readonly embedded = computed(() => !!this.lockedEnrollmentId());
  readonly targetMatches = computed(() => this.store.scopeMatches(this.lockedEnrollmentId(), this.lockedCohortId()) &&
    (!this.embedded() || this.selectedStudentId() === this.lockedEnrollmentId()));
  readonly viewSnapshot = computed(() => this.targetMatches() && this.store.confirmedTopicSnapshot());
  readonly viewDataAvailable = computed(() => this.targetMatches() && this.store.dataAvailable());
  readonly progressChanged = output<void>();
  readonly students = this.store.students;
  readonly statuses = ALL_SHEET_STATUSES;
  readonly query = signal("");
  readonly documentaryFilters = signal(defaultDocumentaryFilters());
  readonly statusFilter = signal<"all" | SheetStatus>("all");
  readonly selectedStudentId = this.store.selectedEnrollmentId;
  @ViewChild("sheetDrawer", { static: true }) private sheetDrawer?: ElementRef<HTMLDialogElement>;
  readonly drawerMode = signal<"preparation" | "evaluation" | null>(null);
  readonly drawerVisible = computed(() => this.drawerMode() !== null);
  readonly drawerMessage = signal("");
  readonly evaluationOpen = computed(() => this.drawerMode() === "evaluation");
  readonly evaluationTopicId = signal("");
  readonly preparationTopicId = signal("");
  readonly preparationContent = signal("");
  readonly preparationSaving = signal(false);
  readonly drawerScope = signal("");
  readonly actionError = signal("");
  readonly drawerInScope = computed(() => this.targetMatches() && !this.drawerMessage() && sheetDrawerInScope(this.drawerScope(), this.store.drawerContext()));
  readonly preparationDrawerOpen = computed(() => this.drawerMode() === "preparation" && this.drawerInScope() && !!this.preparationTopicId());
  readonly preparationTopic = computed(() => this.preparationDrawerOpen() && this.viewSnapshot() ? this.allSheets().find(item => item.topicId === this.preparationTopicId()) : undefined);
  readonly preparationEditable = computed(() => this.isStudent() && this.viewDataAvailable() &&
    ["not_started", "in_progress", "rework"].includes(this.preparationTopic()?.status ?? ""));
  readonly sheetTotal = this.store.sheetTotal;

  constructor() {
    effect(() => {
      const enrollmentId = this.lockedEnrollmentId();
      const cohortId = this.lockedCohortId();
      untracked(() => this.store.configureScope(enrollmentId, cohortId));
    });
    effect(() => {
      const scope = this.store.drawerContext();
      untracked(() => {
        if (this.drawerVisible() && this.drawerScope() && this.drawerScope() !== scope) {
          this.drawerMessage.set("sheets.drawer.contextChanged");
          this.preparationContent.set("");
        }
        this.documentaryFilters.set(defaultDocumentaryFilters());
      });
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

  // The dialog shell is always in the DOM. Open it synchronously in the
  // click handler, before Angular renders the contextual content.
  private openDrawer(mode: "preparation" | "evaluation"): void {
    this.drawerMode.set(mode);
    this.actionError.set("");
    try {
      openSheetNativeDialog(this.sheetDrawer?.nativeElement);
      console.info("PEDAGOGIE-003C-R4A: SHEETS_DRAWER_OPEN", mode);
    } catch (error) {
      // Keep an explicit in-page error instead of silently abandoning a click.
      console.error("SHEETS_DRAWER_OPEN_FAILED", error);
      this.actionError.set("sheets.drawer.openFailed");
      this.closeDrawer();
    }
  }

  openPreparation(topicId: string): void {
    this.drawerScope.set(this.store.drawerContext());
    this.drawerMessage.set("");
    this.preparationTopicId.set(topicId);
    this.evaluationTopicId.set("");
    const topic = this.allSheets().find(item => item.topicId === topicId);
    this.preparationContent.set("");
    if (!topic || !this.viewSnapshot()) {
      this.drawerMessage.set("sheets.drawer.unavailable");
    } else {
      this.preparationContent.set(topic.preparationContent);
    }
    this.openDrawer("preparation");
  }

  closeDrawer(): void {
    this.drawerMode.set(null);
    this.drawerScope.set("");
    this.drawerMessage.set("");
    this.preparationTopicId.set("");
    this.evaluationTopicId.set("");
    this.preparationContent.set("");
    const dialog = this.sheetDrawer?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  closePreparation(): void { this.closeDrawer(); }

  updatePreparation(event: Event): void {
    this.preparationContent.set((event.target as HTMLTextAreaElement).value);
  }

  async savePreparation(submit: boolean): Promise<void> {
    const topicId = this.preparationTopicId();
    if (!topicId || !this.preparationEditable() || this.preparationSaving()) return;
    const scope = this.drawerScope();
    this.preparationSaving.set(true);
    try {
      if (await this.store.savePreparation(topicId, this.preparationContent(), submit) &&
          this.drawerInScope() && this.drawerScope() === scope && this.preparationTopicId() === topicId) {
        this.progressChanged.emit();
        this.closePreparation();
      }
    } finally { this.preparationSaving.set(false); }
  }

  openEvaluation(topicId = ""): void {
    this.drawerScope.set(this.store.drawerContext());
    this.drawerMessage.set("");
    this.preparationTopicId.set("");
    this.preparationContent.set("");
    this.evaluationTopicId.set(topicId);
    if (!this.canEvaluate()) {
      this.drawerMessage.set("sheets.drawer.evaluationDenied");
    } else if (!this.viewSnapshot() || !this.selectedStudentId() || !this.sheetTotal() ||
        (topicId && !this.allSheets().some(sheet => sheet.topicId === topicId))) {
      this.drawerMessage.set("sheets.drawer.unavailable");
    }
    this.openDrawer("evaluation");
  }

  closeEvaluation(): void { this.closeDrawer(); }
}
