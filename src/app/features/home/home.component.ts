import { ccpLabel } from "../../core/models/competency-acquisition";
import { LearnerDashboardSummaryComponent } from "../../shared/ui/learner-dashboard-summary.component";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject, DestroyRef, signal,
} from "@angular/core";
import { KeyValuePipe } from "@angular/common";
import { Router, RouterLink } from "@angular/router";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TrainingSessionApiStoreService } from "../../core/api-data/training-session-api-store.service";
import { HomeDashboardApiStoreService } from "../../core/api-data/home-dashboard-api-store.service";
import { SessionService } from "../../core/session/session.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import type { AlertLevel } from "../../core/models/app.models";
import { ProgressBarComponent } from "../../shared/ui/progress-bar.component";
import { StatusPillComponent } from "../../shared/ui/status-pill.component";
import { TypeBadgeComponent } from "../../shared/ui/type-badge.component";

interface HomeAlert {
  id: string;
  level: AlertLevel;
  titleKey: string;
  detailKey: string;
  titleParams: Record<string, string | number>;
  detailParams: Record<string, string | number>;
}

@Component({
  selector: "app-home",
  imports: [
    RouterLink,
    KeyValuePipe,
    TranslatePipe,
    ProgressBarComponent,
    StatusPillComponent,
    TypeBadgeComponent,
    LearnerDashboardSummaryComponent,
  ],
  templateUrl: "./home.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeComponent {
  readonly ccpLabel = ccpLabel;
  readonly sessionService = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly dashboard = inject(HomeDashboardApiStoreService);

  private readonly trainingSessions=inject(TrainingSessionApiStoreService);
  private readonly router=inject(Router);
  private readonly activeClock=signal(Date.now());
  readonly activePromotions=computed(()=>{
    const now=this.activeClock();
    const ids=new Set(this.trainingSessions.apiSessions().filter(x=>x.status==="inprogress" && x.hasActivePerformance &&
      !!x.activePerformanceUntilUtc && Date.parse(x.activePerformanceUntilUtc)>now).map(x=>x.cohortId));
    return this.workspace.contextCohorts().filter(c=>ids.has(c.apiId));
  });
  readonly activeFeedError=this.trainingSessions.loadError;
  readonly activeFeedLoading=this.trainingSessions.loading;
  constructor(){
    const timer=setInterval(()=>{this.activeClock.set(Date.now());if(this.sessionService.role()==="direction")void this.trainingSessions.reload();},15000);
    inject(DestroyRef).onDestroy(()=>clearInterval(timer));
  }
  openActivePromotion(id:string):void {
    if(!this.activePromotions().some(c=>c.id===id))return;
    const cohort=this.activePromotions().find(c=>c.id===id);
    const running=this.trainingSessions.apiSessions().filter(x=>x.cohortId===cohort?.apiId && x.status==="inprogress" && x.hasActivePerformance && Date.parse(x.activePerformanceUntilUtc ?? "")>Date.now());
    this.workspace.selectContextCohort(id);
    // If only driving is active, open the driving screen; otherwise open the room screen.
    void this.router.navigate([running.length && running.every(x=>x.type==="driving")?"/conduite":"/seances"]);
  }
  readonly promotion = computed(() => ({
    name: this.text(this.workspace.cohort()?.name),
    start: this.formatDate(this.workspace.cohort()?.start),
    end: this.formatDate(this.workspace.cohort()?.end),
  }));
  readonly studentFormationSummary = computed(() => {
    const program = this.workspace.program();
    const cohort = this.workspace.cohort();
    const parts = [this.text(program?.name), this.text(cohort?.name)].filter(Boolean);
    const endDate = this.formatDate(cohort?.end);
    if (endDate) parts.push(endDate);
    return parts.join(" · ");
  });
  readonly students = computed(() => this.dashboard.students());
  readonly metrics = computed(() => this.dashboard.metrics());
  readonly metricsAvailable = this.dashboard.metricsAvailable;
  readonly deliveredHoursAvailable = this.dashboard.deliveredHoursAvailable;
  readonly learnerHoursAvailable = this.dashboard.learnerHoursAvailable;
  readonly studentSummary = this.dashboard.selfSummary;
  readonly nextSessions = this.dashboard.nextSessions;
  readonly nextSessionsAvailable = this.dashboard.nextSessionsAvailable;
  readonly observationsAvailable = this.dashboard.observationsAvailable;
  readonly timelineAvailable = this.dashboard.timelineAvailable;
  readonly studentDashboardLoading = this.dashboard.loading;
  readonly studentProgressState = this.dashboard.studentProgressState;
  readonly canRetryStudentProgress = computed(() =>
    this.workspace.remoteWorkspaceLoaded() && !!this.workspace.cohort()?.apiId);

  retryStudentProgress(): void {
    if (this.canRetryStudentProgress()) void this.dashboard.reload();
  }
  readonly studentsToWatch = computed(() =>
    [...this.students()]
      .sort((a, b) => b.catchupHours - a.catchupHours)
      .slice(0, 6),
  );
  readonly trainerStudents = computed(() => [...this.students()].slice(0, 6));
  readonly statusCounts = computed(() => ({
    good: this.students().filter((s) => s.status === "good").length,
    warning: this.students().filter((s) => s.status === "warning").length,
    late: this.students().filter((s) => s.status === "late").length,
    unclassified: Math.max(0, this.metrics().learners - this.students().filter(s => ["good", "warning", "late"].includes(s.status)).length),
  }));

  get alerts(): HomeAlert[] {
    const result: HomeAlert[] = [];
    const catchup = this.students().filter(
      (student) => student.catchupHours > 10,
    );
    if (catchup.length) {
      result.push({
        id: "catchup-over-10",
        level: "danger",
        titleKey: "home.direction.alerts.real.catchup.title",
        detailKey: "home.direction.alerts.real.catchup.detail",
        titleParams: { count: catchup.length },
        detailParams: {
          names: catchup
            .map(
              (student) =>
                `${this.fullName(student)} (${student.catchupHours} h)`,
            )
            .join(", "),
        },
      });
    }

    const openAlerts = this.dashboard.openAlerts();
    if (openAlerts > 0) {
      result.push({
        id: "backend-open-alerts",
        level: "warning",
        titleKey: "home.direction.alerts.real.open.title",
        detailKey: "home.direction.alerts.real.open.detail",
        titleParams: { count: openAlerts },
        detailParams: {},
      });
    }
    return result;
  }

  get trainerAgenda() {
    return this.dashboard.trainerAgenda();
  }

  todayFormatted(): string {
    const locale = this.sessionService.role() === "formateur" && document.documentElement.lang === "en" ? "en-GB" : "fr-FR";
    return new Intl.DateTimeFormat(locale, { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  }


  get observations() {
    return this.dashboard.observations();
  }

  get timeline() {
    return this.dashboard.timeline();
  }

  get sam() {
    return this.dashboard.selfStudent();
  }

  studentFileLink(): string[] {
    // The own dossier API resolves the authenticated learner; no dashboard ID is required.
    return ["/mon-dossier"];
  }

  fullName(s: { firstName: string; lastName: string }) {
    return [this.text(s.firstName), this.text(s.lastName)]
      .filter(Boolean)
      .join(" ");
  }

  roleIsDirection() {
    const r = this.sessionService.role();
    return r === "direction" || r === "secretariat";
  }

  roleIsTrainer() {
    return this.sessionService.role() === "formateur";
  }

  alertClasses(l: AlertLevel) {
    return l === "danger"
      ? "bg-[#fee3df]"
      : l === "warning"
        ? "bg-[#ffefc9]"
        : "bg-[#e5f2ff]";
  }

  alertIcon(l: AlertLevel) {
    return l === "info" ? "ph-info" : "ph-warning";
  }

  alertIconClass(l: AlertLevel) {
    return l === "danger"
      ? "text-[#f04438]"
      : l === "warning"
        ? "text-[#79550c]"
        : "text-[#2b66a4]";
  }

  dot(s: "valid" | "absence" | "driving" | "classroom") {
    return s === "valid"
      ? "bg-[#22a84b]"
      : s === "absence"
        ? "bg-[#ed2e38]"
        : s === "driving"
          ? "bg-[#f8a11a]"
          : "bg-[#2a64a2]";
  }

  private formatDate(value: unknown): string {
    const text = this.text(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
    const [year, month, day] = text.split("-");
    return `${day}/${month}/${year}`;
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }
}
