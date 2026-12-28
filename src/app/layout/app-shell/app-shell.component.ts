import { HttpClient } from "@angular/common/http";
import { environment } from "../../environments/environment";
import { BillingFeedback } from "../../features/billing/billing-feedback";
import billingLabels from "../../features/billing/billing.json";
import { OnboardingFeedbackService } from "../../core/administration/onboarding-feedback.service";
import { TranslateService } from "../../core/i18n/translate.service";
import { AuthTokenStore } from "../../core/session/auth-token.store";
import { OidcApplicationSessionService } from "../../core/oidc/oidc-application-session.service";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
  NavigationEnd,
} from "@angular/router";
import { firstValueFrom } from "rxjs";
import { RealtimeService } from "../../core/realtime/realtime.service";
import { SignatureApiService } from "../../core/signatures/signature-api.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { AttentionService } from "../../core/attention/attention.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { contextModuleVisible } from "../../core/navigation/context-module-policy";
import { ReferentialApiStoreService } from "../../core/api-data/referential-api-store.service";
import { APP_NAV_ITEMS } from "../../core/navigation/app-navigation.config";
import { DrivingModuleAvailabilityService } from "../../core/access/driving-module-availability.service";
import { StatisticsModuleAvailabilityService } from "../../core/access/statistics-module-availability.service";
import { GlobalSearchService } from "../../core/search/global-search.service";
import { AuthGateService } from "../../core/session/auth-gate.service";
import { SessionService } from "../../core/session/session.service";
import { WorkspaceAccessSyncService } from "../../core/session/workspace-access-sync.service";
import { ApplicationNotificationService, NOTIFICATION_FILTERS, type NotificationFilter } from "../../core/notifications/application-notification.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { PublishedBrandingService } from "../../core/branding/published-branding.service";
import { ProgramLogoComponent } from "../../shared/branding/program-logo.component";
import { ContextSwitcherComponent } from "../../shared/workspace/context-switcher.component";

const MOBILE_PRIORITY: Record<string, string[]> = {
  direction: ["/accueil", "/organisation", "/planning", "/stagiaires"],
  formateur: ["/accueil", "/planning", "/stagiaires", "/seances"],
  stagiaire: ["/accueil", "/planning", "/distanciel", "/certification"],
  secretariat: ["/accueil", "/planning", "/stagiaires", "/documents"],
  jury: ["/jury"],
};

@Component({
  selector: "app-shell",
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    TranslatePipe,
    ContextSwitcherComponent,
    ProgramLogoComponent,
  ],
  providers: [WorkspaceAccessSyncService],
  templateUrl: "./app-shell.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppShellComponent {
  readonly onboardingFeedback = inject(OnboardingFeedbackService);
  readonly translate = inject(TranslateService);
  toggleLanguage(): void { this.translate.setLocale(this.translate.locale() === "fr" ? "en" : "fr"); }
  private readonly router = inject(Router);
  readonly sessionService = inject(SessionService);
  private readonly authGate = inject(AuthGateService);
  private readonly notifications = inject(ApplicationNotificationService);
  readonly workspace = inject(WorkspaceContextService);
  readonly accessSync = inject(WorkspaceAccessSyncService);
  readonly publishedBranding = inject(PublishedBrandingService);
  readonly publishedTheme = this.publishedBranding.configuration;
  readonly access = inject(AccessPolicyService);
  readonly statisticsAvailability = inject(StatisticsModuleAvailabilityService);
  readonly drivingAvailability = inject(DrivingModuleAvailabilityService);
  readonly attention = inject(AttentionService);
  private readonly globalSearch = inject(GlobalSearchService);

  private readonly signatureApi = inject(SignatureApiService);
  private readonly signatureRealtime = inject(RealtimeService);
  readonly pendingSignatures = signal<number | null>(null);
  private signatureSequence = 0;
  private signatureKey = "";
  private async refreshSignatureCount(): Promise<void> {
    const actor = this.sessionService.session();
    const key = JSON.stringify([actor?.userId, actor?.organizationId]);
    const sequence = ++this.signatureSequence;
    if (key !== this.signatureKey) { this.signatureKey = key; this.pendingSignatures.set(null); }
    if (!actor || this.sessionService.role() !== "stagiaire" || !this.access.can("signatures.view")) {
      this.pendingSignatures.set(null); return;
    }
    try {
      const [attendance, observations] = await Promise.all([
        firstValueFrom(this.signatureApi.myAttendance()), firstValueFrom(this.signatureApi.myPendingObservations())
      ]);
      if (sequence !== this.signatureSequence || key !== JSON.stringify([this.sessionService.session()?.userId, this.sessionService.session()?.organizationId])) return;
      const rows = new Map([...attendance, ...observations].map(x => [x.id, x]));
      this.pendingSignatures.set([...rows.values()].filter(x => x.status === "pending" || x.status === "viewed").length);
    } catch { if (sequence === this.signatureSequence) this.pendingSignatures.set(null); }
  }
  readonly mobileOpen = signal(false);
  readonly notificationsOpen = signal(false);
  readonly notificationFilters = NOTIFICATION_FILTERS;
  readonly notificationFilter = signal<NotificationFilter>("all");
  readonly filteredNotifications = computed(() => {
    const filter = this.notificationFilter();
    return this.attention.items().filter(item => filter === "all" || item.category === filter);
  });
  readonly searchOpen = signal(false);
  readonly searchQuery = signal("");

  readonly homePath = computed(() => this.access.defaultPath());

  private readonly referentialStore = inject(ReferentialApiStoreService);
  readonly navItems = computed(() =>
    APP_NAV_ITEMS.filter(
      (item) =>
        this.access.can(item.permission) &&
        contextModuleVisible(item.module, this.workspace.program()?.enabledModules ?? null,
          this.referentialStore.items().find(r => !!this.workspace.cohort()?.referentialVersionId && (r.apiId === this.workspace.cohort()?.referentialVersionId || r.id === this.workspace.cohort()?.referentialVersionId))?.enabledModules ?? null,
          !!this.workspace.cohort()) &&
        (item.path !== "/statistiques" || this.statisticsAvailability.isEnabledForCurrentOrganization()) &&
        (item.path !== "/conduite" || this.drivingAvailability.isEnabledForCurrentOrganization()) &&
        (item.path !== "/mes-stages-tuteur" || this.access.canOpenTutorWorkspace()) &&
        (!item.requiredRoles?.length ||
          this.access.hasAnyRole(...item.requiredRoles)),
    ),
  );

  readonly mobileNavItems = computed(() => {
    const items = this.navItems();
    const preferred = MOBILE_PRIORITY[this.sessionService.role()] ?? [];
    const primary = preferred
      .map((path) => items.find((item) => item.path === path))
      .filter((item): item is (typeof items)[number] => !!item);
    const remaining = items.filter(
      (item) => !primary.some((candidate) => candidate.path === item.path),
    );
    return [...primary, ...remaining].slice(0, 4);
  });

  readonly hasMoreMobileNav = computed(
    () => this.navItems().length > this.mobileNavItems().length,
  );

  readonly searchResults = computed(() =>
    this.globalSearch.search(this.searchQuery()),
  );

  readonly billingOwner = signal(false);
  readonly billingFeedback = inject(BillingFeedback);
  readonly billingText = computed(()=>billingLabels[this.translate.locale()]);
  readonly quotaLabel = computed(()=>{
    const key = this.billingFeedback.issue().replace("BILLING_QUOTA_","").toLowerCase();
    const labels = this.billingText().labels;
    return Object.hasOwn(labels,key) ? labels[key as keyof typeof labels] : "";
  });

  constructor() {
    const http = inject(HttpClient);
    effect(onCleanup=>{
      const actor = this.sessionService.session();
      this.billingFeedback.issue.set("");
      this.billingOwner.set(false);
      if (!actor?.organizationId) return;
      const request = http.get<{owner:boolean}>(environment.apiBaseUrl+"/api/v1/billing/access")
        .subscribe({next:r=>this.billingOwner.set(r.owner),error:()=>this.billingOwner.set(false)});
      onCleanup(()=>request.unsubscribe());
    });
    effect(onCleanup => {
      const query = this.searchOpen() ? this.searchQuery() : "";
      this.workspace.selection(); this.workspace.remoteWorkspaceLoaded();
      this.sessionService.session(); this.access.can("access.manage");
      const timer = setTimeout(() => void this.globalSearch.loadAccounts(query), 250);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      this.sessionService.session(); this.access.can("signatures.view"); this.signatureApi.personalQueueRevision();
      void this.refreshSignatureCount();
    });
    effect(() => {
      const event = this.signatureRealtime.lastEvent();
      if (event?.typeKey.startsWith("pedagora.signature.")) void this.refreshSignatureCount();
    });
    const signatureNavigation = this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd) void this.refreshSignatureCount();
    });
    inject(DestroyRef).onDestroy(() => signatureNavigation.unsubscribe());
    // This timer only displays an advisory; it cannot extend an OIDC session.
    const checkExpiry = () => this.oidcExpiryWarning.set(this.oidcSession.expiryWarning());
    checkExpiry();
    const expiryTimer = setInterval(checkExpiry, 5000);
    inject(DestroyRef).onDestroy(() => clearInterval(expiryTimer));
    effect(() => {
      void this.publishedBranding.load(this.workspace.organization()?.apiId ?? "");
    });
    // Context changes close the panel; new notifications only update its badge.
    effect(() => {
      this.notifications.scope();
      this.notificationsOpen.set(false);
      this.notificationFilter.set("all");
    });
  }

  roleLabelKey(): string {
    if (this.access.isDedicatedTutor()) return "tutorWorkspace.nav";
    // Use the effective workspace roles for display; UserRole is a legacy UI subset.
    if (this.access.isReadOnly()) {
      return "access.roles.read_only";
    }
    if (this.access.hasAnyRole("site_direction")) {
      return "access.roles.site_direction";
    }
    if (this.access.hasAnyRole("pedagogical_manager")) {
      return "common.roles.pedagogical_manager";
    }
    return `common.roles.${this.sessionService.role()}`;
  }

  onSearchInput(event: Event): void {
    this.searchQuery.set((event.target as HTMLInputElement).value);
    this.searchOpen.set(true);
    this.notificationsOpen.set(false);
  }

  openSearch(): void {
    this.searchOpen.set(true);
    this.notificationsOpen.set(false);
  }

  openFirstSearchResult(): void {
    const first = this.searchResults()[0];
    if (first) this.openSearchResult(first.path);
  }

  openSearchResult(path: string): void {
    this.searchOpen.set(false);
    this.searchQuery.set("");
    void this.router.navigateByUrl(path);
  }

  toggleNotifications(): void {
    this.notificationsOpen.update((value) => !value);
    if (this.notificationsOpen()) this.notificationFilter.set("all");
    this.searchOpen.set(false);
  }

  selectNotificationFilter(filter: NotificationFilter): void {
    this.notificationFilter.set(filter);
  }

  onNotificationTabKey(event: KeyboardEvent, filter: NotificationFilter): void {
    const index = this.notificationFilters.indexOf(filter);
    const count = this.notificationFilters.length;
    const next = event.key === "ArrowRight" ? (index + 1) % count
      : event.key === "ArrowLeft" ? (index + count - 1) % count
      : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    const target = this.notificationFilters[next];
    this.selectNotificationFilter(target);
    (event.currentTarget as HTMLElement).parentElement
      ?.querySelector<HTMLElement>(`[data-notification-tab="${target}"]`)?.focus();
  }

  @HostListener("document:click", ["$event"])
  closeNotificationsOutside(event: MouseEvent): void {
    if (this.notificationsOpen() && event.target instanceof Element &&
        !event.target.closest("[data-notification-center]")) this.notificationsOpen.set(false);
  }

  openAttention(id: string, path: string): void {
    this.attention.markRead(id);
    this.notificationsOpen.set(false);
    void this.router.navigateByUrl(path);
  }

  attentionToneClass(level: "info" | "warning" | "danger"): string {
    if (level === "danger") return "bg-[#fdeaea] text-[#c33d3d]";
    if (level === "warning") return "bg-[#fff2df] text-[#b66d08]";
    return "bg-[#eaf3fc] text-[#245c97]";
  }

  toggleMobile(): void {
    this.mobileOpen.update((value) => !value);
    this.searchOpen.set(false);
    this.notificationsOpen.set(false);
  }

  closeMobile(): void {
    this.mobileOpen.set(false);
  }

  @HostListener("document:keydown.escape")
  closeOverlays(): void {
    this.mobileOpen.set(false);
    this.searchOpen.set(false);
    this.notificationsOpen.set(false);
  }

  private readonly hybridTokens = inject(AuthTokenStore);
  private readonly oidcSession = inject(OidcApplicationSessionService);
  readonly isOidcSession = computed(() => this.hybridTokens.isOidc());
  readonly organizationsPath = computed(() => this.isOidcSession() ? "/mes-organisations" : "/choisir-espace");
  readonly logoutBusy = signal(false);
  readonly oidcExpiryWarning = signal(false);

  async openCentralLogout(): Promise<void> {
    if (this.logoutBusy() || !this.isOidcSession() || !this.sessionService.isConnected()) return;
    this.logoutBusy.set(true);
    this.closeMobile();
    try { await this.router.navigateByUrl("/auth/logout"); }
    finally { this.logoutBusy.set(false); }
  }

  async logout(): Promise<void> {
    if (this.logoutBusy()) return;
    this.accessSync.pause();
    this.logoutBusy.set(true);
    this.closeMobile();
    try {
      await this.logoutLocal();
    } finally { this.logoutBusy.set(false); }
  }

  private async logoutLocal(): Promise<void> {
    if (this.hybridTokens.isOidc()) {
      try { await this.oidcSession.clearLocal(); }
      catch { this.notifications.error("auth.errors.logoutFailed", "/connexion"); }
      finally { this.sessionService.disconnect(); await this.router.navigateByUrl("/connexion"); }
      return;
    }
    try {
      await firstValueFrom(this.authGate.revokeSession());
    } catch {
      this.notifications.error("auth.errors.logoutFailed", "/connexion");
    } finally {
      this.authGate.logout();
      this.sessionService.disconnect();
      await this.router.navigateByUrl("/connexion");
    }
  }
}
