import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { CohortApiStoreService } from "../../core/api-data/cohort-api-store.service";
import { CohortCapacityQueueComponent } from "../../shared/ui/cohort-capacity-queue.component";
import { StudentApiStoreService } from "../../core/api-data/student-api-store.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import type { StudentStatus } from "../../core/models/app.models";
import type { StudentDirectoryItem } from "../../core/models/students.models";
import { ContextualTrainingDataService } from "../../core/workspace/contextual-training-data.service";
import { WorkspaceContextOverlayService } from "../../core/workspace/workspace-context-overlay.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { SessionService } from "../../core/session/session.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { ProgressBarComponent } from "../../shared/ui/progress-bar.component";
import {
  AddStudentDrawerComponent,
  type CreateStudentPayload,
} from "./add-student-drawer/add-student-drawer.component";

@Component({
  selector: "app-students",
  imports: [
    RouterLink,
    TranslatePipe,
    ProgressBarComponent,
    AddStudentDrawerComponent,
    CohortCapacityQueueComponent,
  ],
  templateUrl: "./students.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentsComponent {
  readonly contextData = inject(ContextualTrainingDataService);
  readonly workspace = inject(WorkspaceContextService);
  readonly store = inject(StudentApiStoreService);
  readonly cohortStore = inject(CohortApiStoreService);
  readonly stageFilter = signal("all");
  stageState(student: StudentDirectoryItem): string {
    return this.access.can("internships.view") ? student.stageState ?? "unknown" : "unknown";
  }
  private readonly contextOverlay = inject(WorkspaceContextOverlayService);
  private readonly session = inject(SessionService);
  readonly access = inject(AccessPolicyService);
  private readonly drawerScope = signal("");
  private readonly creationScope = computed(() => {
    const s = this.workspace.selection();
    const actor = this.session.session();
    return JSON.stringify([actor?.userId, actor?.organizationId, s.organizationId, s.siteId, s.programId, s.cohortId]);
  });
  readonly selectedCreationCohort = computed(() => {
    const s = this.workspace.selection();
    if (!this.workspace.remoteWorkspaceLoaded() || !s.organizationId || !s.siteId || !s.programId || !s.cohortId) return null;
    return this.workspace.contextCohorts().find(c => c.id === s.cohortId && !!c.apiId) ?? null;
  });
  readonly creationContextChanged = computed(() => this.drawerScope() !== this.creationScope());
  readonly drawerOpen = signal(false);
  readonly creatingStudent = signal(false);
  readonly createdStudentName = signal("");
  readonly createdWaiting = signal(false);
  readonly search = signal("");
  readonly promotionId = signal("all");
  readonly status = signal<"all" | "unavailable" | StudentStatus>("all");

  readonly promotions = computed(() => {
    return this.workspace.contextCohorts().filter(cohort => !!cohort.apiId).map((cohort) => ({ id: cohort.apiId ?? "", name: cohort.name ?? "" }));
  });

  readonly students = computed(() => this.store.students());

  readonly filteredStudents = computed(() => {
    const query = this.search().trim().toLocaleLowerCase("fr");
    const promotionId = this.promotionId();
    const status = this.status();

    return this.students().filter((student) => {
      const fullName =
        `${student.firstName ?? ""} ${student.lastName ?? ""}`.toLocaleLowerCase(
          "fr",
        );
      const matchesSearch = !query || `${fullName} ${student.email ?? ""}`.toLocaleLowerCase("fr").includes(query);
      const matchesPromotion =
        promotionId === "all" || (student.promotionId ?? "") === promotionId;
      const matchesStatus = status === "all" || (status === "unavailable" ? student.metricsAvailable === false : student.metricsAvailable !== false && student.status === status);
      return matchesSearch && matchesPromotion && matchesStatus && (this.stageFilter() === "all" || this.stageState(student) === this.stageFilter());
    });
  });

  readonly total = computed(() => this.students().length);

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly requestedCreate = signal(false);

  constructor() {
    this.route.queryParamMap.subscribe(params => this.requestedCreate.set(params.get("action") === "create"));
    effect(() => {
      if (!this.requestedCreate() || !this.workspace.remoteWorkspaceLoaded()) return;
      this.requestedCreate.set(false);
      if (this.access.can("students.create")) this.openAddDrawer();
      void this.router.navigate([], {relativeTo: this.route, queryParams: {action: null}, queryParamsHandling: "merge", replaceUrl: true});
    });
    effect(() => {
      this.creationScope();
      this.createdStudentName.set("");
      this.createdWaiting.set(false);
      this.promotionId.set("all");
      this.stageFilter.set("all");
    });
  }

  openWorkContext(): void { this.contextOverlay.requestOpen(); }

  openAddDrawer(): void {
    if (this.creatingStudent() || !this.access.can("students.create")) return;
    if (!this.selectedCreationCohort()) { this.openWorkContext(); return; }
    this.drawerScope.set(this.creationScope());
    this.drawerOpen.set(true);
  }

  closeAddDrawer(): void {
    if (this.creatingStudent()) return;
    this.drawerOpen.set(false);
  }

  async createStudent(payload: CreateStudentPayload): Promise<void> {
    if (!this.access.can("students.create") || this.creatingStudent() || !this.drawerOpen() || this.creationContextChanged() ||
        this.selectedCreationCohort()?.id !== payload.promotionId) return;
    const scope = this.creationScope();
    this.creatingStudent.set(true);
    try {
      const receipt = await this.store.create(payload);
      if (!receipt || receipt.kind !== "invitation" || scope !== this.creationScope()) return;

      // Confirmation is deliberately about the invitation, NOT a persisted enrollment.
      this.createdStudentName.set(`${receipt.firstName} ${receipt.lastName}`.trim());
      this.createdWaiting.set(receipt.status === "waitingForCapacity");
      void this.cohortStore.reload();
      this.drawerOpen.set(false);
      // Keep the accepted-for-processing message visible; HTTP 202 is not an enrollment.
    } finally {
      this.creatingStudent.set(false);
    }
  }

  updateSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value ?? "");
  }

  updatePromotion(event: Event): void {
    this.promotionId.set((event.target as HTMLSelectElement).value ?? "all");
  }

  updateStatus(event: Event): void {
    this.status.set(
      ((event.target as HTMLSelectElement).value || "all") as
        "all" | "unavailable" | StudentStatus,
    );
  }

  initials(student: StudentDirectoryItem): string {
    const first = student.firstName?.charAt(0) ?? "";
    const last = student.lastName?.charAt(0) ?? "";
    return `${first}${last}`.toUpperCase();
  }

  statusLabelKey(status: StudentStatus): string {
    return `students.status.${status}`;
  }

  statusClasses(status: StudentStatus): string {
    return status === "good"
      ? "bg-[#d8f8df] text-[#18a547]"
      : status === "warning"
        ? "bg-[#fff1d2] text-[#a16a00]"
        : "bg-[#ffe3e3] text-[#c33c3c]";
  }
}
