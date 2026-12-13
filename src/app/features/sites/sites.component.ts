import { ConfirmationService } from "../../core/confirmation/confirmation.service";
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from "@angular/core";
import { OrganizationAdministrationApiService, type OrganizationOnboardingStatus } from "../../core/administration/organization-administration-api.service";
import { SessionService } from "../../core/session/session.service";
import { Router } from "@angular/router";
import { SiteApiStoreService } from "../../core/api-data/site-api-store.service";
import { ReferentialApiStoreService } from "../../core/api-data/referential-api-store.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";
import type { SiteFormValue, SiteOperationalStatus, SiteProfile } from "../../core/models/sites.models";
import { ApplicationNotificationService } from "../../core/notifications/application-notification.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { filterAndSortSites, siteManagerOptions, type SiteSort } from "./site-list-filters";
import { SiteDrawerComponent } from "./site-drawer/site-drawer.component";

@Component({
  selector: "app-sites",
  imports: [TranslatePipe, SiteDrawerComponent],
  templateUrl: "./sites.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SitesComponent {
  private readonly confirmation = inject(ConfirmationService);
  private readonly router = inject(Router);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly translate = inject(TranslateService);
  readonly access = inject(AccessPolicyService);
  readonly workspace = inject(WorkspaceContextService);
  readonly store = inject(SiteApiStoreService);
  private readonly referentialStore = inject(ReferentialApiStoreService);
  private readonly administration = inject(OrganizationAdministrationApiService);
  private readonly session = inject(SessionService);
  private readonly onboardingRevision = signal(0);
  private readonly onboardingResult = signal<{
    organizationId: string; userId: string; status: OrganizationOnboardingStatus | null; failed: boolean;
  } | null>(null);
  readonly onboardingState = computed<"loading" | "unavailable" | "blocked" | "ready">(() => {
    const organizationId = this.workspace.organization()?.apiId;
    const userId = this.session.session()?.userId;
    const result = this.onboardingResult();
    if (!organizationId || !userId) return "unavailable";
    if (!result || result.organizationId !== organizationId || result.userId !== userId) return "loading";
    if (result.failed || !result.status) return "unavailable";
    return result.status.ready === true ? "ready" : "blocked";
  });
  readonly canManageSites = computed(() => this.access.can("sites.manage"));
  readonly canAddSite = computed(() => this.canManageSites() && this.onboardingState() === "ready");
  readonly query = signal("");
  readonly status = signal<"all" | SiteOperationalStatus>("all");
  readonly managerFilter = signal("");
  readonly sort = signal<SiteSort>("nameAsc");
  readonly drawerOpen = signal(false);
  readonly editingSite = signal<SiteProfile | null>(null);

  readonly organizationSites = computed(() =>
    this.store.sites().filter((site) => site.organizationId === (this.workspace.organization()?.id ?? "")),
  );

  readonly managerOptions = computed(() => siteManagerOptions(this.organizationSites(), this.translate.locale()));
  readonly selectedManager = computed(() => this.managerOptions().some(option => option.key === this.managerFilter()) ? this.managerFilter() : "");
  readonly filteredSites = computed(() => filterAndSortSites(this.organizationSites(), this.query(), this.status(),
    this.selectedManager(), this.sort(), this.translate.locale()));

  readonly statusTotals = computed(() => {
    const sites = this.organizationSites();
    return { active: sites.filter(s => s.status === "active").length, attention: sites.filter(s => s.status === "attention").length, inactive: sites.filter(s => s.status === "inactive").length };
  });

  readonly totals = computed(() => this.organizationSites().reduce(
    (acc, site) => ({
      students: acc.students + (site.students ?? 0),
      trainers: acc.trainers + (site.trainers ?? 0),
      programs: acc.programs + (site.programs ?? 0),
      alerts: acc.alerts + (site.alerts ?? 0),
    }),
    { students: 0, trainers: 0, programs: 0, alerts: 0 },
  ));

  constructor() {
    effect(onCleanup => {
      const organizationId = this.workspace.organization()?.apiId;
      const userId = this.session.session()?.userId;
      const revision = this.onboardingRevision();
      this.onboardingResult.set(null);
      if (!organizationId || !userId || !this.canManageSites()) return;
      let active = true;
      const isCurrent = () => active && this.onboardingRevision() === revision
        && this.workspace.organization()?.apiId === organizationId
        && this.session.session()?.userId === userId;
      const subscription = this.administration.onboardingStatus(organizationId).subscribe({
        next: status => {
          if (!isCurrent()) return;
          const valid = status?.organizationId === organizationId && typeof status.ready === "boolean";
          this.onboardingResult.set({ organizationId, userId, status: valid ? status : null, failed: !valid });
        },
        error: () => {
          if (isCurrent()) this.onboardingResult.set({ organizationId, userId, status: null, failed: true });
        },
      });
      onCleanup(() => { active = false; subscription.unsubscribe(); });
    });
    effect(() => {
      if (this.workspace.remoteWorkspaceError())
        this.notifications.error("sites.real.workspaceError", "/etablissements");
    });
  }

  setStatus(value: string): void {
    this.status.set(value as "all" | SiteOperationalStatus);
  }

  setSort(value: string): void {
    if (value === "nameAsc" || value === "nameDesc" || value === "codeAsc" || value === "codeDesc") this.sort.set(value);
  }

  resetFilters(): void {
    this.query.set("");
    this.status.set("all");
    this.managerFilter.set("");
    this.sort.set("nameAsc");
  }

  retryOnboarding(): void {
    this.onboardingResult.set(null);
    this.onboardingRevision.update(value => value + 1);
  }

  openOrganizationSetup(): void {
    if (this.access.can("organization.dashboard")) void this.router.navigateByUrl("/organisation");
  }

  addSite(): void {
    if (!this.canAddSite()) return;
    this.store.saveError.set(null);
    this.editingSite.set(null);
    this.drawerOpen.set(true);
  }

  editSite(site: SiteProfile): void {
    if (!this.canManageSites()) return;
    this.store.saveError.set(null);
    this.editingSite.set(site);
    this.drawerOpen.set(true);
  }

  async deleteSite(site: SiteProfile): Promise<void> {
    if (!this.access.can("sites.delete")) return;
    const confirmed = await this.confirmation.ask({ message: this.translate.instant("sites.delete.confirm", { name: site.name }), titleKey: "confirmation.deleteSiteTitle", confirmKey: "confirmation.delete", tone: "danger", subject: site.name, detail: site.code });
    if (!confirmed || !this.access.can("sites.delete") || !this.organizationSites().some(item => item.id === site.id)) return;
    await this.store.delete(site.id);
  }

  async saveSite(value: SiteFormValue): Promise<void> {
    if (!this.canManageSites()) return;
    const current = this.editingSite();
    if (!current && !this.canAddSite()) return;
    const previousSiteIds = new Set(this.store.sites().map(site => site.id));
    const saved = current
      ? await this.store.update(current.id, value)
      : await this.store.create(this.workspace.organization()?.id ?? "", value);
    if (!saved) {
      if (!current) this.retryOnboarding();
      return;
    }
    await this.referentialStore.reload();
    if (!current) {
      const newSites = this.store.sites().filter(site => !previousSiteIds.has(site.id));
      if (newSites.length === 1 && newSites[0].status !== "inactive") this.workspace.selectSite(newSites[0].id);
    }
    this.drawerOpen.set(false);
    this.editingSite.set(null);
  }

  openSite(site: SiteProfile): void {
    if (site.status === "inactive") { this.editSite({ ...site, status: "active" }); return; }
    this.workspace.selectSite(site.id);
    void this.router.navigate(["/etablissements", site.id]);
  }

  statusClass(status: SiteOperationalStatus): string {
    return status === "active"
      ? "bg-[#e6f7ec] text-[#1b8f4d]"
      : status === "attention"
        ? "bg-[#fff1d2] text-[#8b6100]"
        : "bg-[#eef1f5] text-[#667085]";
  }
}
