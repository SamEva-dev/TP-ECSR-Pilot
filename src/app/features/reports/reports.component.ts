import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from "@angular/core";
import { ReportsApiStoreService } from "../../core/api-data/reports-api-store.service";
import { AuditJournalComponent } from "../../shared/audit/audit-journal.component";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { ProgressBarComponent } from "../../shared/ui/progress-bar.component";
import { StatusPillComponent } from "../../shared/ui/status-pill.component";

type ReportType =
  "individual" | "hours" | "absences" | "progress" | "promotion" | "internship";

@Component({
  selector: "app-reports",
  imports: [TranslatePipe, ProgressBarComponent, StatusPillComponent, AuditJournalComponent],
  templateUrl: "./reports.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportsComponent {
  private readonly store = inject(ReportsApiStoreService);
  readonly selectedReport = signal<ReportType>("individual");
  readonly promotionId = this.store.promotionId;
  readonly hasExportContext = this.store.hasSelectedPromotion;
  readonly canExportReport = () => this.hasExportContext() && this.store.canExport() &&
    !this.store.loading() && !this.store.loadError() &&
    (this.selectedReport() !== "internship" || (!this.store.internshipLoading() && !this.store.internshipLoadError()));
  readonly attendanceCounts = this.store.attendanceCounts;
  readonly loading = this.store.loading;
  readonly loadError = this.store.loadError;
  readonly students = this.store.students;
  readonly totalCompletedHours = this.store.totalCompletedHours;
  readonly totalCatchupHours = this.store.totalCatchupHours;
  readonly averageProgress = this.store.averageProgress;
  readonly internshipPeriods = this.store.internshipPeriods;
  readonly internshipPlannedHours = this.store.internshipPlannedHours;
  readonly internshipCompletedHours = this.store.internshipCompletedHours;
  readonly internshipRemainingHours = this.store.internshipRemainingHours;
  readonly internshipLoading = this.store.internshipLoading;
  readonly internshipLoadError = this.store.internshipLoadError;

  get promotions() {
    return this.store.promotions();
  }

  readonly reportTypes: { key: ReportType; labelKey: string }[] = [
    { key: "individual", labelKey: "reports.types.individual" },
    { key: "hours", labelKey: "reports.types.hours" },
    { key: "absences", labelKey: "reports.types.absences" },
    { key: "progress", labelKey: "reports.types.progress" },
    { key: "promotion", labelKey: "reports.types.promotion" },
    { key: "internship", labelKey: "reports.types.internship" },
  ];

  selectReport(type: ReportType) {
    this.selectedReport.set(type);
    this.store.setInternshipReportEnabled(type === "internship");
  }

  updatePromotion(event: Event) {
    const value = (event.target as HTMLSelectElement).value ?? "";
    this.store.selectPromotion(value);
  }

  promotionName() {
    return this.store.promotionName();
  }
  reportTitleKey() {
    return `reports.sections.${this.selectedReport()}.title`;
  }
  print() {
    if (!this.canExportReport()) return;
    window.print();
  }
  exportPdf() {
    if (!this.canExportReport()) return;
    window.print();
  }
  exportExcel() {
    if (!this.canExportReport()) return;
    void this.store.exportExcel();
  }
}
