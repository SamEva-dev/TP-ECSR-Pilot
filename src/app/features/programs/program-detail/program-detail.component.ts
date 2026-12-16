import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { AccessPolicyService } from "../../../core/access/access-policy.service";
import { ProgramApiStoreService } from "../../../core/api-data/program-api-store.service";
import { ReferentialApiStoreService } from "../../../core/api-data/referential-api-store.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import type {
  ProgramCatalogItem,
  ProgramFormValue,
} from "../../../core/models/programs.models";
import { ApplicationNotificationService } from "../../../core/notifications/application-notification.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { ProgramDrawerComponent } from "../program-drawer/program-drawer.component";

@Component({
  selector: "app-program-detail",
  imports: [RouterLink, TranslatePipe, ProgramDrawerComponent],
  templateUrl: "./program-detail.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgramDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly notifications = inject(ApplicationNotificationService);
  readonly store = inject(ProgramApiStoreService);
  readonly access = inject(AccessPolicyService);
  readonly statusBusy = signal(false);
  readonly statusError = signal("");
  readonly referentials = inject(ReferentialApiStoreService);
  readonly workspace = inject(WorkspaceContextService);
  readonly drawerOpen = signal(false);
  readonly programId = this.route.snapshot.paramMap.get("id") ?? "";

  readonly program = computed(
    () =>
      this.store.programs().find((item) => item.id === this.programId &&
        this.workspace.contextProgramApiIds(item.canViewWithoutOffering === true ? [item.apiId] : []).has(item.apiId)) ?? null,
  );
  readonly associatedReferentials = computed(() => {
    const id = this.program()?.apiId;
    return id ? this.referentials.items().filter(item => item.programApiId === id) : [];
  });
  readonly activeReferential = computed(() =>
    this.associatedReferentials().find(item => item.status === "active") ?? null,
  );
  readonly draftReferential = computed(() =>
    this.associatedReferentials().find(item => item.status === "draft") ?? null,
  );
  readonly referentialRequired = computed(() =>
    this.referentials.remoteLoaded() && !this.referentials.loading() &&
    !this.referentials.loadError() && !this.activeReferential(),
  );
  readonly organizationSites = computed(() =>
    this.workspace.sites().map((site) => ({
      ...site,
      id: site.id ?? "",
      name: site.name ?? "",
      city: site.city ?? "",
      code: site.code ?? "",
    })),
  );
  readonly offeredSites = computed(() => {
    const program = this.program();
    return this.organizationSites().map((site) => ({
      ...site,
      enabled: !!program?.siteIds.includes(site.id),
    }));
  });
  readonly enabledSiteCount = computed(
    () => this.offeredSites().filter((site) => site.enabled).length,
  );
  readonly cohorts = computed(() => {
    const program = this.program();
    if (!program) return [];
    const allowed = new Set(this.workspace.contextCohorts().map(cohort => cohort.apiId));
    return this.organizationSites().flatMap((site) =>
      this.workspace
        .siteCohorts(site.id)
        .filter((cohort) => cohort.programId === program.id && allowed.has(cohort.apiId))
        .map((cohort) => ({
          ...cohort,
          name: cohort.name ?? "",
          start: cohort.start ?? "",
          end: cohort.end ?? "",
          studentCount: cohort.studentCount ?? 0,
          siteName: site.name ?? "",
        })),
    );
  });

  readonly contextualStudentCount = computed(() => this.cohorts().reduce((sum, cohort) => sum + Number(cohort.studentCount ?? 0), 0));
  readonly contextualActiveCohortCount = computed(() => this.cohorts().filter(cohort => cohort.status === "active").length);

  constructor() {
    effect(() => { this.workspace.selection(); this.drawerOpen.set(false); });
    effect(() => {
      if (this.workspace.remoteWorkspaceError())
        this.notifications.error(
          "programs.real.workspaceError",
          `/formations/${this.programId}`,
        );
    });
    effect(() => {
      if (this.referentials.loadError())
        this.notifications.error(
          "referentials.api.loadError",
          `/formations/${this.programId}`,
        );
    });
  }

  edit(): void {
    if (!this.program() || !this.access.can("programs.manage")) return;
    this.drawerOpen.set(true);
  }

  async save(value: ProgramFormValue): Promise<void> {
    if (!this.program() || !this.access.can("programs.manage")) return;
    if (await this.store.update(this.programId, value))
      this.drawerOpen.set(false);
  }

  async changeStatus(target: "active" | "inactive"): Promise<void> {
    const program = this.program();
    if (!program || !this.access.can("programs.manage") || this.statusBusy() || program.status === target) return;
    this.statusError.set("");
    if (target === "active" && !program.responsibleTrainerAuthGateUserId) {
      this.statusError.set("programs.lifecycle.responsibleRequired");
      this.notifications.error("programs.lifecycle.responsibleRequired", `/formations/${this.programId}`);
      return;
    }
    this.statusBusy.set(true);
    try { await this.store.changeStatus(this.programId, target, key => this.statusError.set(key)); }
    finally { this.statusBusy.set(false); }
  }

  async toggleSite(siteId: string): Promise<void> {
    if (!this.program() || !this.access.can("programs.manage")) return;
    await this.store.toggleSite(this.programId, siteId);
  }

  statusClass(status: ProgramCatalogItem["status"]): string {
    return status === "active"
      ? "bg-[#e6f7ec] text-[#1b8f4d]"
      : status === "draft"
        ? "bg-[#fff1d2] text-[#8b6100]"
        : "bg-[#eef1f5] text-[#667085]";
  }
}
