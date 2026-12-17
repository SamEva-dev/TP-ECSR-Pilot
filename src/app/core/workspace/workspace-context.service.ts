import { scopedProgramIds } from "./context-scope";
import { AuthTokenStore } from "../session/auth-token.store";
import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { RealtimeService } from "../realtime/realtime.service";
import { WorkspaceApiService, type WorkspaceSiteApi } from "./workspace-api.service";
import { SessionService } from "../session/session.service";
import { OidcApplicationSessionService } from "../oidc/oidc-application-session.service";
import { RuntimeDataLoaderService } from "../api-data/runtime-data-loader.service";
import { clearRuntimeData } from "../api-data/runtime-data.store";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import type { CohortResponse } from "../training/training-catalog-api.service";
import type {
  ProgramOffering,
  WorkspaceAccessRule,
  WorkspaceSelection,
} from "../models/workspace.models";

const STORAGE_PREFIX = "tp-ecsr-pilot.workspace-context";

@Injectable({ providedIn: "root" })
export class WorkspaceContextService {
  private readonly tokens = inject(AuthTokenStore);
  private readonly sessionService = inject(SessionService);
  private readonly oidc = inject(OidcApplicationSessionService);
  private readonly workspaceApi = inject(WorkspaceApiService);
  private readonly realtime = inject(RealtimeService);
  private readonly runtimeData = inject(RuntimeDataLoaderService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly organizationsSignal = signal<any[]>([]);
  private readonly sitesSignal = signal<any[]>([]);
  private readonly inactiveSitesSignal = signal<any[]>([]);
  private readonly programsSignal = signal<any[]>([]);
  private readonly offeringsSignal = signal<any[]>([]);
  private readonly cohortsSignal = signal<any[]>([]);
  readonly contextAdjusted = signal(false);
  readonly remoteWorkspaceLoaded = signal(false);
  readonly remoteWorkspaceError = signal(false);
  readonly remoteWorkspaceDataError = signal(false);
  private readonly selectionSignal = signal<WorkspaceSelection>({
    organizationId: "",
    siteId: "",
    programId: "",
    cohortId: "",
    level: "organization",
  });
  private sessionKey = "";
  private loadSequence = 0;

  readonly selection = this.selectionSignal.asReadonly();
  readonly activeLevel = computed<"organization" | "site" | "program" | "cohort">(() => {
    const selection = this.selectionSignal();
    if (selection.level) return selection.level;
    if (selection.cohortId) return "cohort";
    if (selection.programId) return "program";
    if (selection.siteId) return "site";
    return "organization";
  });
  readonly access = computed<WorkspaceAccessRule>(() => {
    const selected = this.tokens.isOidc()
      ? (this.oidc.ready() ? this.oidc.bootstrapResult()?.selectedWorkspaceId : null)
      : this.sessionService.session()?.organizationId;
    // Platform access cannot be inferred from authentication. Broad access must
    // come from a separate explicit server-side platform authorization contract.
    return {
      scope: 'organization',
      organizationIds: selected ? [selected] : [],
      locked: !selected,
    };
  });
  readonly isLocked = computed(() => this.access().locked !== false);

  readonly organizations = computed(() =>
    this.organizationsSignal().filter((organization) =>
      this.canAccessOrganization(organization.id),
    ),
  );

  readonly sites = computed(() => {
    const organizationId = this.selectionSignal().organizationId;
    return this.sitesSignal().filter(
      (site) =>
        site.organizationId === organizationId && this.canAccessSite(site.id),
    );
  });

  /** Administrative inventory only; never used to select an operational context. */
  readonly administrativeSites = computed(() => {
    const organizationId = this.selectionSignal().organizationId;
    if (!organizationId || !this.canAccessOrganization(organizationId)) return [];
    const operational = this.sites();
    const ids = new Set(operational.map(site => site.id));
    return [...operational, ...this.inactiveSitesSignal().filter(site =>
      site.organizationId === organizationId && !ids.has(site.id) &&
      (this.access().organizationIds || this.access().scope === "platform" || this.access().siteIds?.includes(site.id)))];
  });

  readonly programs = computed(() => {
    const siteId = this.selectionSignal().siteId;
    const programIds = this.offeringsSignal()
      .filter(
        (offering) =>
          offering.siteId === siteId &&
          offering.active &&
          this.canAccessOffering(offering),
      )
      .map((offering) => offering.programId);
    return this.programsSignal().filter((program) =>
      programIds.includes(program.id),
    );
  });

  readonly cohorts = computed(() => {
    const selection = this.selectionSignal();
    const offering = this.findOffering(selection.siteId, selection.programId);
    if (!offering) return [];
    return this.cohortsSignal().filter(
      (cohort) =>
        cohort.offeringId === offering.id && this.canAccessCohort(cohort.id),
    );
  });

  readonly organization = computed(
    () =>
      this.organizationsSignal().find(
        (item) => item.id === this.selectionSignal().organizationId,
      ) ?? null,
  );
  readonly site = computed(
    () =>
      this.sitesSignal().find(
        (item) => item.id === this.selectionSignal().siteId,
      ) ?? null,
  );
  readonly program = computed(
    () =>
      this.programsSignal().find(
        (item) => item.id === this.selectionSignal().programId,
      ) ?? null,
  );
  readonly cohort = computed(
    () =>
      this.cohortsSignal().find(
        (item) => item.id === this.selectionSignal().cohortId,
      ) ?? null,
  );

  sitePrograms(siteId: string): any[] {
    if (!this.sites().some((site) => site.id === siteId)) return [];
    const programIds = new Set(
      this.offeringsSignal()
        .filter(
          (offering) =>
            offering.siteId === siteId &&
            offering.active &&
            this.canAccessOffering(offering),
        )
        .map((offering) => offering.programId),
    );
    return this.programsSignal().filter((program) =>
      programIds.has(program.id),
    );
  }

  siteCohorts(siteId: string): any[] {
    if (!this.sites().some((site) => site.id === siteId)) return [];
    const offerings = this.offeringsSignal().filter(
      (offering) =>
        offering.siteId === siteId && this.canAccessOffering(offering),
    );
    return this.cohortsSignal()
      .filter(
        (cohort) =>
          offerings.some((offering) => offering.id === cohort.offeringId) &&
          this.canAccessCohort(cohort.id),
      )
      .map((cohort) => {
        const programId = offerings.find(
          (offering) => offering.id === cohort.offeringId,
        )?.programId;
        return {
          ...cohort,
          programId,
          programName:
            this.programsSignal().find((program) => program.id === programId)
              ?.name ?? "",
        };
      });
  }
  /** Shared catalogue scope. Unlinked catalogue entries are organization-only. */
  contextProgramApiIds(unlinkedIds: readonly string[] = []): Set<string> {
    if (!this.remoteWorkspaceLoaded() || !this.organization() || this.isLocked()) return new Set();
    const level = this.activeLevel();
    const selectedSite = this.site();
    const sites = level === "organization" ? this.sites() : selectedSite ? [selectedSite] : [];
    const ids = sites.flatMap(site => this.sitePrograms(site.id).map(program => program.apiId as string).filter(Boolean));
    return scopedProgramIds(level, ids, this.program()?.apiId, unlinkedIds);
  }

  /** Authorized cohort choices for the current workspace level. Never infer a cohort from a broader scope. */
  contextCohorts(): any[] {
    const level = this.activeLevel();
    const selected = this.cohort();
    if (level === "cohort") return selected && this.cohorts().some((item) => item.apiId === selected.apiId) ? [selected] : [];
    const siteRows = level === "organization" ? this.sites() : this.site() ? [this.site()] : [];
    const candidates = siteRows.flatMap((site) => this.siteCohorts(site.id));
    const programId = this.program()?.id;
    const filtered = level === "program" ? candidates.filter((item) => item.programId === programId) : candidates;
    return [...new Map(filtered.filter((item) => item.apiId).map((item) => [item.apiId, item])).values()];
  }

  /** Authorized active offer at a specific site, without changing the user's current workspace. */
  offeringForSiteProgram(siteId: string, programId: string): ProgramOffering | null {
    if (!this.sites().some(site => site.id === siteId)) return null;
    return this.offeringsSignal().find(item =>
      item.siteId === siteId && item.programId === programId &&
      item.active && this.canAccessOffering(item)
    ) ?? null;
  }

  activeOfferingForContext(): ProgramOffering | null {
    const site = this.site();
    const program = this.program();
    if (!site || !program) return null;
    return (
      this.offeringsSignal().find(
        (item) =>
          item.siteId === site.id &&
          item.programId === program.id &&
          item.active &&
          this.canAccessOffering(item),
      ) ?? null
    );
  }

  /** Apply the server's committed response without waiting for the next workspace GET. */
  applySavedCohort(dto: CohortResponse): string | null {
    const organization = this.organization();
    const offering = this.offeringsSignal().find(
      (item) => item.apiId === dto.programOfferingId,
    );
    const site = this.sitesSignal().find((item) => item.apiId === dto.siteId);
    if (
      !organization ||
      organization.apiId !== dto.organizationId ||
      !site ||
      site.organizationId !== organization.id ||
      !offering ||
      offering.siteId !== site.id ||
      !this.canAccessOffering(offering) ||
      (this.access().cohortIds && !this.access().cohortIds?.includes(dto.key))
    )
      return null;
    const cohort = {
      id: dto.key,
      apiId: dto.id,
      offeringId: offering.id,
      name: dto.name,
      shortName: dto.code,
      start: dto.startDate,
      end: dto.endDate,
      status: dto.status,
      studentCount: dto.learnerCount,
      capacity: dto.capacity,
      referentialVersionId: dto.referentialVersionId,
    };
    this.cohortsSignal.update((items) => {
      const index = items.findIndex((item) => item.apiId === dto.id);
      return index < 0
        ? [...items, cohort]
        : items.map((item, i) => (i === index ? cohort : item));
    });
    return cohort.id;
  }

  cohortNameByApiId(id: string): string | null {
    return this.cohortsSignal().find((item) => item.apiId === id)?.name ?? null;
  }

  cohortReferentialVersionByApiId(id: string): string | null {
    return (
      this.cohortsSignal().find((item) => item.apiId === id)
        ?.referentialVersionId ?? null
    );
  }

  readonly secondaryLabel = computed(() => {
    const site = this.site();
    const program = this.program();
    const cohort = this.cohort();
    return [site ? `${site.code} — ${site.city}` : null, program?.name, cohort?.shortName]
      .filter(Boolean)
      .join(" · ");
  });

  readonly breadcrumb = computed(() =>
    [
      this.organization()?.shortName,
      this.site() ? `${this.site()!.code} — ${this.site()!.city}` : null,
      this.program()?.name,
      this.cohort()?.shortName,
    ]
      .filter(Boolean)
      .join(" > "),
  );

  readonly canSwitch = computed(() => {
    if (this.isLocked()) return false;
    return (
      this.organizations().length > 1 ||
      this.sites().length > 1 ||
      this.programs().length > 1 ||
      this.cohorts().length > 1
    );
  });

  async reload(): Promise<void> {
    await this.loadRemoteWorkspace(this.sessionKey || "current");
  }

  /** Access changes are different from ordinary catalog refresh: do not keep
   * the old snapshot on failure or allow a late hydration to repopulate it. */
  discardAccessSnapshot(): void {
    ++this.loadSequence;
    this.runtimeData.invalidate();
    clearRuntimeData();
    this.organizationsSignal.set([]);
    this.sitesSignal.set([]);
    this.inactiveSitesSignal.set([]);
    this.programsSignal.set([]);
    this.offeringsSignal.set([]);
    this.cohortsSignal.set([]);
    this.remoteWorkspaceLoaded.set(false);
    this.remoteWorkspaceError.set(false);
    this.remoteWorkspaceDataError.set(false);
    this.contextAdjusted.set(false);
    this.selectionSignal.set({organizationId: "", siteId: "", programId: "", cohortId: "", level: "organization"});
  }

  async refreshAfterAccessCheck(): Promise<boolean> {
    const key = this.sessionKey;
    if (!key || key === "anonymous" || !this.sessionService.session()) return false;
    this.discardAccessSnapshot();
    await this.loadRemoteWorkspace(key);
    return key === this.sessionKey && this.remoteWorkspaceLoaded() && !this.remoteWorkspaceError();
  }

  constructor() {
    effect(() => {
      const event = this.realtime.lastEvent();
      if (
        !event ||
        !/^(pedagora\.organization\.training-site\.|pedagora\.catalog\.(program\.|offering\.|referential-version\.)|pedagora\.training\.(cohort\.|enrollment\.|cohort-viewer-assignment\.|cohort-trainer-assignment\.))/.test(
          event.typeKey,
        )
      )
        return;
      untracked(() => {
        if (this.sessionService.session() && this.remoteWorkspaceLoaded())
          void this.reload();
      });
    });
    effect(() => {
      const session = this.sessionService.session();
      // The active AuthGate organization is part of the security boundary.
      // Users can hold the same role in multiple organizations; neither the
      // email nor the role alone may key a workspace cache or selection.
      const key = session?.userId && session.organizationId
        ? `${session.userId}:${session.organizationId}`
        : "anonymous";
      if (key === this.sessionKey) return;
      this.sessionKey = key;
      this.discardAccessSnapshot();
      this.selectionSignal.set(this.resolveInitialSelection(key));
      if (session) void this.loadRemoteWorkspace(key);
    });
  }

  private async loadRemoteWorkspace(key: string): Promise<void> {
    const sequence = ++this.loadSequence;
    const hadSnapshot = this.remoteWorkspaceLoaded();
    this.remoteWorkspaceError.set(false);
    this.remoteWorkspaceDataError.set(false);
    try {
      const dto = await this.workspaceApi.load();
      if (sequence !== this.loadSequence || key !== this.sessionKey) return;
      const organizations = dto.organizations.map((item) => ({
        id: item.key,
        apiId: item.id,
        code: item.code,
        name: item.name,
        shortName: item.shortName,
        city: item.city,
        active: item.active,
        primaryColor: item.primaryColor,
        secondaryColor: item.secondaryColor,
        countryCode: item.countryCode,
      }));
      const orgApiToKey = new Map(
        dto.organizations.map((item) => [item.id, item.key]),
      );
      const mapSite = (item: WorkspaceSiteApi) => ({
        id: item.key,
        apiId: item.id,
        organizationId:
          item.organizationKey ||
          orgApiToKey.get(item.organizationId) ||
          item.organizationId,
        code: item.code ?? "",
        name: item.name ?? "",
        city: item.city ?? "",
        address: item.address ?? "",
        postalCode: item.postalCode ?? "",
        phone: item.phone ?? "",
        email: item.email ?? "",
        manager: item.manager ?? "",
        managerAuthGateUserId: item.managerAuthGateUserId ?? null,
        status: item.status ?? (item.active ? "active" : "inactive"),
        active: item.active ?? false,
      });
      const sites = dto.sites.map(mapSite);
      const inactiveSites = (dto.inactiveSites ?? []).filter(item => item.status === "inactive" && !item.active).map(mapSite);
      this.organizationsSignal.set(organizations);
      this.sitesSignal.set(sites);
      this.inactiveSitesSignal.set(inactiveSites);
      const programs = (dto.programs ?? []).map((item) => ({
        id: item.key,
        apiId: item.id,
        code: item.code,
        name: item.name,
        category: item.category,
        familyCode: item.familyCode,
        icon: item.icon,
        active: item.status === "active",
        enabledModules: item.enabledModules as any,
      }));
      const offerings = (dto.offerings ?? []).map((item) => ({
        id: item.key,
        apiId: item.id,
        siteId: item.siteKey,
        programId: item.programKey,
        active: item.active,
      }));
      const offeringApiToKey = new Map(
        (dto.offerings ?? []).map((item) => [item.id, item.key]),
      );
      const cohorts = (dto.cohorts ?? []).map((item) => ({
        id: item.key,
        apiId: item.id,
        offeringId:
          offeringApiToKey.get(item.programOfferingId) ??
          item.programOfferingId,
        name: item.name,
        shortName: item.code,
        start: item.startDate,
        end: item.endDate,
        status: item.status.toLowerCase() as
          "draft" | "planned" | "active" | "completed" | "cancelled",
        studentCount: item.learnerCount,
        capacity: item.capacity,
        referentialVersionId: item.referentialVersionId,
      }));
      this.programsSignal.set(programs);
      this.offeringsSignal.set(offerings);
      this.cohortsSignal.set(cohorts);
      const apiSelection = dto.defaultSelection ?? null;
      const defaultSelection = apiSelection
        ? {
            organizationId:
              dto.organizations.find(
                (x) => x.id === apiSelection.organizationId,
              )?.key ?? "",
            siteId:
              dto.sites.find((x) => x.id === apiSelection.siteId)?.key ?? "",
            programId:
              dto.programs.find((x) => x.id === apiSelection.programId)?.key ??
              "",
            cohortId:
              dto.cohorts.find((x) => x.id === apiSelection.cohortId)?.key ??
              "",
            level: (apiSelection.cohortId ? "cohort" : apiSelection.programId ? "program" : apiSelection.siteId ? "site" : "organization") as WorkspaceSelection["level"],
          }
        : null;

      const restored = this.restore(key);
      const retained = restored && hadSnapshot && !this.isSelectionAccessible(restored)
        ? this.retainAccessibleAncestor(restored) : null;
      // A learner or single-scope trainer must not remain stranded at
      // a previously persisted organization/site/program level. Only use the
      // actual cohort in the server-filtered workspace, never invent a scope.
      const singleScopedCohort = this.singleAuthorizedScopedSelection();
      const preferredManagedSite = this.singleManagedSiteSelection();
      const selection =
        singleScopedCohort ?? (restored && this.isSelectionAccessible(restored) &&
          (restored.siteId || !preferredManagedSite)
          ? restored
          : retained ?? preferredManagedSite ?? (defaultSelection && this.isSelectionAccessible(defaultSelection)
            ? defaultSelection
            : this.resolveInitialSelection(key)));
      // The workspace bootstrap is the authority for the user's accessible
      // organization/site/program/cohort. Optional page data must NOT prevent
      // an authorized trainer from entering the workspace when a secondary
      // reporting or catalog request fails.
      if (sequence !== this.loadSequence || key !== this.sessionKey) return;
      if (retained) this.contextAdjusted.set(true);
      this.selectionSignal.set(selection);
      this.sessionService.setPromotion(selection.cohortId);
      this.persist(selection);
      this.remoteWorkspaceLoaded.set(true);
      this.remoteWorkspaceError.set(false);
      void this.runtimeData.hydrateWorkspace(
        dto,
        selection,
        () => sequence === this.loadSequence && key === this.sessionKey,
      ).catch(() => {
        // Keep the validated workspace usable; secondary data may be retried
        // on navigation/reload. Do not erase the tenant boundary or selection.
        if (sequence !== this.loadSequence || key !== this.sessionKey) return;
        this.remoteWorkspaceDataError.set(true);
      });
    } catch {
      if (sequence !== this.loadSequence || key !== this.sessionKey) return;
      this.notifications.error("workspace.api.loadFailed", "/accueil");
      if (hadSnapshot) {
        this.remoteWorkspaceError.set(true);
        return;
      }
      this.runtimeData.invalidate();
      clearRuntimeData();
      this.organizationsSignal.set([]);
      this.sitesSignal.set([]);
      this.inactiveSitesSignal.set([]);
      this.programsSignal.set([]);
      this.offeringsSignal.set([]);
      this.cohortsSignal.set([]);
      this.remoteWorkspaceLoaded.set(false);
      this.remoteWorkspaceError.set(true);
    }
  }

  selectOrganization(organizationId: string): void {
    const single = this.singleAuthorizedScopedSelection();
    if (single?.organizationId === organizationId) { this.commit(single); return; }
    const organization = this.organizations().find((item) => item.id === organizationId);
    if (!organization) return;
    this.commit({
      organizationId: organization.id,
      siteId: "",
      programId: "",
      cohortId: "",
      level: "organization",
    });
  }

  selectSite(siteId: string): void {
    const single = this.singleAuthorizedScopedSelection();
    if (single?.siteId === siteId) { this.commit(single); return; }
    const site = this.sites().find((item) => item.id === siteId);
    if (!site) return;
    this.commit({
      organizationId: site.organizationId,
      siteId: site.id,
      programId: "",
      cohortId: "",
      level: "site",
    });
  }

  selectProgram(programId: string): void {
    const single = this.singleAuthorizedScopedSelection();
    if (single && single.programId === programId && single.siteId === this.selectionSignal().siteId) { this.commit(single); return; }
    const siteId = this.selectionSignal().siteId;
    const offering = this.findOffering(siteId, programId);
    if (!offering || !this.canAccessOffering(offering)) return;
    this.commit({
      ...this.selectionSignal(),
      programId,
      cohortId: "",
      level: "program",
    });
  }

  selectCohort(cohortId: string): void {
    const cohort = this.cohorts().find((item) => item.id === cohortId);
    if (!cohort) return;
    this.commit({ ...this.selectionSignal(), cohortId, level: "cohort" });
  }

  /** Narrow the current authorized context to a cohort, in one validated commit. */
  selectContextCohort(cohortId: string): void {
    if (!this.remoteWorkspaceLoaded() || !this.contextCohorts().some(item => item.id === cohortId)) return;
    const selection = this.selectionFromCohort(cohortId);
    if (selection.level === "cohort" && this.isSelectionAccessible(selection)) this.commit(selection);
  }

  private retainAccessibleAncestor(selection: WorkspaceSelection): WorkspaceSelection | null {
    const program: WorkspaceSelection = { ...selection, cohortId: "", level: "program" };
    if (selection.programId && this.isSelectionAccessible(program)) return program;
    const site: WorkspaceSelection = { ...selection, programId: "", cohortId: "", level: "site" };
    if (selection.siteId && this.isSelectionAccessible(site)) return site;
    const org: WorkspaceSelection = { ...site, siteId: "", level: "organization" };
    return this.isSelectionAccessible(org) ? org : null;
  }

  private resolveInitialSelection(key: string): WorkspaceSelection {
    const restored = this.restore(key);
    if (restored && this.isSelectionAccessible(restored)) return restored;

    // A learner without an enrollment in this organization must not inherit
    // the first arbitrary cohort; the server restricts student cohorts to
    // their actual enrollments.
    if (this.sessionService.role() === "stagiaire") {
      const authorized = this.cohortsSignal()
        .map(item => this.selectionFromCohort(item.id))
        .find(selection => selection.level === "cohort" && this.isSelectionAccessible(selection));
      if (authorized) return authorized;
      const organization = this.organizationsSignal().find(item => this.canAccessOrganization(item.id));
      return { organizationId: organization?.id ?? "", siteId: "", programId: "", cohortId: "", level: "organization" };
    }

    const cohort = this.cohortsSignal().find((item) =>
      this.canAccessCohort(item.id),
    );
    if (cohort) return this.selectionFromCohort(cohort.id);

    const offering = this.offeringsSignal().find((item) =>
      this.canAccessOffering(item),
    );
    if (offering) {
      const fallbackCohort = this.cohortsSignal().find(
        (item) => item.offeringId === offering.id,
      );
      if (fallbackCohort) return this.selectionFromCohort(fallbackCohort.id);
    }

    const firstOrg = this.organizationsSignal()[0];
    const firstSite = firstOrg
      ? this.sitesSignal().find((x) => x.organizationId === firstOrg.id)
      : undefined;
    const firstOffering = firstSite
      ? this.offeringsSignal().find(
          (x) => x.siteId === firstSite.id && x.active,
        )
      : undefined;
    const firstCohort = firstOffering
      ? this.cohortsSignal().find((x) => x.offeringId === firstOffering.id)
      : undefined;
    return {
      organizationId: firstOrg?.id ?? "",
      siteId: firstSite?.id ?? "",
      programId: firstOffering?.programId ?? "",
      cohortId: firstCohort?.id ?? "",
      level: firstCohort ? "cohort" : firstOffering ? "program" : firstSite ? "site" : "organization",
    };
  }

  private singleManagedSiteSelection(): WorkspaceSelection | null {
    const roles = new Set((this.sessionService.session()?.roles ?? []).map(role => role.toLowerCase()));
    if (roles.size !== 1 || !roles.has("pedagorapilot.sitedirection")) return null;
    // Do not infer access from role/name. These rows come only from the
    // server-filtered operational bootstrap for the authenticated organization.
    const allowed = this.sitesSignal().filter(site => this.canAccessSite(site.id));
    if (allowed.length !== 1) return null;
    return { organizationId: allowed[0].organizationId, siteId: allowed[0].id,
      programId: "", cohortId: "", level: "site" };
  }

  private singleAuthorizedScopedSelection(): WorkspaceSelection | null {
    const role = this.sessionService.role();
    if (role !== "stagiaire" && role !== "formateur") return null;
    if (role === "formateur") {
      // Do not collapse a trainer's broader authorized workspace into a cohort.
      // Only pin a single complete hierarchy when there is no other authorized
      // site or active offering in the server-filtered workspace.
      const sites = this.sitesSignal().filter(site => this.canAccessSite(site.id));
      const offers = this.offeringsSignal().filter(offer => offer.active && this.canAccessOffering(offer));
      if (sites.length !== 1 || offers.length !== 1) return null;
    }
    const candidates = this.cohortsSignal()
      .map(item => this.selectionFromCohort(item.id))
      .filter(selection => selection.level === "cohort" && this.isSelectionAccessible(selection));
    return candidates.length === 1 ? candidates[0] : null;
  }

  private selectionFromCohort(cohortId: string): WorkspaceSelection {
    const cohort = this.cohortsSignal().find((item) => item.id === cohortId);
    if (!cohort)
      return { organizationId: "", siteId: "", programId: "", cohortId: "", level: "organization" };
    const offering = this.offeringsSignal().find((item) => item.id === cohort.offeringId);
    if (!offering)
      return { organizationId: "", siteId: "", programId: "", cohortId: "", level: "organization" };
    const site = this.sitesSignal().find((item) => item.id === offering.siteId);
    if (!site)
      return { organizationId: "", siteId: "", programId: "", cohortId: "", level: "organization" };
    return {
      organizationId: site.organizationId,
      siteId: site.id,
      programId: offering.programId,
      cohortId: cohort.id,
      level: "cohort",
    };
  }

  private isSelectionAccessible(selection: WorkspaceSelection): boolean {
    const level = selection.level ?? (selection.cohortId ? "cohort" : selection.programId ? "program" : selection.siteId ? "site" : "organization");
    const organization = this.organizationsSignal().some((item) => item.id === selection.organizationId);
    if (!organization || !this.canAccessOrganization(selection.organizationId)) return false;
    if (level === "organization") return true;

    const site = this.sitesSignal().some((item) => item.id === selection.siteId && item.organizationId === selection.organizationId);
    if (!site || !this.canAccessSite(selection.siteId)) return false;
    if (level === "site") return true;

    const offering = this.findOffering(selection.siteId, selection.programId);
    if (!offering || !this.canAccessOffering(offering) ||
        !this.programsSignal().some(item => item.id === selection.programId)) return false;
    if (level === "program") return true;

    return !!selection.cohortId && this.cohortsSignal().some((item) => item.id === selection.cohortId && item.offeringId === offering.id) && this.canAccessCohort(selection.cohortId);
  }

  private canAccessOrganization(organizationId: string): boolean {
    const access = this.access();
    if (access.scope === "platform") return true;
    if (access.organizationIds) {
      // AuthGate grants access using the organization UUID (API id), while
      // workspace selections and sites use the organization's stable key.
      // Resolve the key to its authorized API id; do not grant access to any
      // organization that was not explicitly present in the active session.
      const organization = this.organizationsSignal().find(
        (item) => item.id === organizationId || item.apiId === organizationId,
      );
      return !!organization && access.organizationIds.some(
        (id) => id === organization.apiId || id === organization.id,
      );
    }
    if (access.siteIds) {
      return this.sitesSignal().some(
        (site) =>
          access.siteIds?.includes(site.id) &&
          site.organizationId === organizationId,
      );
    }
    if (access.offeringIds) {
      return this.offeringsSignal().some((offering) => {
        if (!access.offeringIds?.includes(offering.id)) return false;
        const site = this.sitesSignal().find(
          (item) => item.id === offering.siteId,
        );
        return site?.organizationId === organizationId;
      });
    }
    if (access.cohortIds) {
      return access.cohortIds.some((cohortId) => {
        const cohort = this.cohortsSignal().find(
          (item) => item.id === cohortId,
        );
        const offering = this.offeringsSignal().find(
          (item) => item.id === cohort?.offeringId,
        );
        const site = this.sitesSignal().find(
          (item) => item.id === offering?.siteId,
        );
        return site?.organizationId === organizationId;
      });
    }
    return false;
  }

  private canAccessSite(siteId: string): boolean {
    const access = this.access();
    if (access.scope === "platform" || access.organizationIds) {
      const site = this.sitesSignal().find((item) => item.id === siteId);
      return !!site && this.canAccessOrganization(site.organizationId);
    }
    if (access.siteIds) return access.siteIds.includes(siteId);
    if (access.offeringIds) {
      return this.offeringsSignal().some(
        (offering) =>
          access.offeringIds?.includes(offering.id) &&
          offering.siteId === siteId,
      );
    }
    if (access.cohortIds) {
      return access.cohortIds.some((cohortId) => {
        const cohort = this.cohortsSignal().find(
          (item) => item.id === cohortId,
        );
        const offering = this.offeringsSignal().find(
          (item) => item.id === cohort?.offeringId,
        );
        return offering?.siteId === siteId;
      });
    }
    return false;
  }

  private canAccessOffering(offering: ProgramOffering): boolean {
    const access: WorkspaceAccessRule = this.access();
    if (
      access.scope === "platform" ||
      access.organizationIds ||
      access.siteIds
    ) {
      return this.canAccessSite(offering.siteId);
    }
    if (access.offeringIds) return access.offeringIds.includes(offering.id);
    if (access.cohortIds) {
      return access.cohortIds.some(
        (cohortId) =>
          this.cohortsSignal().find((item) => item.id === cohortId)
            ?.offeringId === offering.id,
      );
    }
    return false;
  }

  private canAccessCohort(cohortId: string): boolean {
    const access = this.access();
    const cohort = this.cohortsSignal().find((item) => item.id === cohortId);
    if (!cohort) return false;
    if (access.cohortIds) return access.cohortIds.includes(cohortId);
    const offering = this.offeringsSignal().find(
      (item) => item.id === cohort.offeringId,
    );
    return !!offering && this.canAccessOffering(offering);
  }

  private findOffering(
    siteId: string,
    programId: string,
  ): ProgramOffering | undefined {
    return this.offeringsSignal().find(
      (item) =>
        item.siteId === siteId && item.programId === programId && item.active,
    );
  }

  private commit(selection: WorkspaceSelection): void {
    this.contextAdjusted.set(false);
    const level = selection.level ?? (selection.cohortId ? "cohort" : selection.programId ? "program" : selection.siteId ? "site" : "organization");
    const normalized: WorkspaceSelection = {
      organizationId: selection.organizationId ?? "",
      siteId: level === "organization" ? "" : (selection.siteId ?? ""),
      programId: level === "organization" || level === "site" ? "" : (selection.programId ?? ""),
      cohortId: level === "cohort" ? (selection.cohortId ?? "") : "",
      level,
    };
    this.selectionSignal.set(normalized);
    this.sessionService.setPromotion(normalized.cohortId);
    void this.runtimeData.hydrateContext(normalized);
    this.persist(normalized);
  }

  private persist(selection: WorkspaceSelection): void {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      `${STORAGE_PREFIX}:${this.sessionKey}`,
      JSON.stringify(selection),
    );
  }

  private restore(key: string): WorkspaceSelection | null {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(`${STORAGE_PREFIX}:${key}`);
    if (!raw) return null;
    try {
      const restored = JSON.parse(raw) as WorkspaceSelection;
      return {
        ...restored,
        level: restored.level ?? (restored.cohortId ? "cohort" : restored.programId ? "program" : restored.siteId ? "site" : "organization"),
      };
    } catch {
      localStorage.removeItem(`${STORAGE_PREFIX}:${key}`);
      return null;
    }
  }
}
