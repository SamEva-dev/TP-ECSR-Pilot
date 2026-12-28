import { UpgradeNavigationService } from "../../features/billing/upgrade-navigation.service";
import { apiErrorCode } from "../errors/api-error-code";
import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import {
  ProgramCatalogApiService,
  type ProgramApiDto,
} from "../catalog/program-catalog-api.service";
import type {
  ProgramCatalogItem,
  ProgramCatalogStatus,
  ProgramFormValue,
} from "../models/programs.models";
import { ReferentialApiStoreService } from "./referential-api-store.service";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { RealtimeService } from "../realtime/realtime.service";
import { SessionService } from "../session/session.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";

@Injectable({ providedIn: "root" })
export class ProgramApiStoreService {
  private readonly upgradeNavigation = inject(UpgradeNavigationService);
  private readonly api = inject(ProgramCatalogApiService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly realtime = inject(RealtimeService);
  private readonly session = inject(SessionService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly referentials = inject(ReferentialApiStoreService);
  private readonly programsSignal = signal<ProgramCatalogItem[]>([]);

  private readonly snapshotKey = signal<string | null>(null);
  private readonly catalogOrganizationId = computed<string | null>(() => {
    const user = this.session.session();
    const organizationId = this.workspace.organization()?.apiId;
    if (!user?.userId || !user.organizationId || typeof organizationId !== "string" ||
        !organizationId || user.organizationId.toLowerCase() !== organizationId.toLowerCase() ||
        !this.workspace.remoteWorkspaceLoaded() || this.workspace.isLocked()) return null;
    return organizationId;
  });
  private readonly catalogKey = computed<string | null>(() => {
    const user = this.session.session();
    const organizationId = this.catalogOrganizationId();
    if (!user?.userId || !organizationId) return null;
    return JSON.stringify([user.userId, organizationId,
      [...(user.roles ?? [])].sort(), [...(user.permissions ?? [])].sort()]);
  });

  // Never render another workspace's cached rows, even before a reactive
  // reload has run. The server remains the authority for all permissions.
  readonly programs = computed(() => {
    const key = this.catalogKey();
    return key && key === this.snapshotKey() ? this.programsSignal() : [];
  });
  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly remoteLoaded = signal(false);
  private generation = 0;
  private request = 0;

  constructor() {
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      const key = this.catalogKey();
      const organizationId = this.catalogOrganizationId();
      const generation = ++this.generation;
      this.snapshotKey.set(null);
      this.programsSignal.set([]);
      this.remoteLoaded.set(false);
      this.loadError.set(false);
      this.loading.set(false);
      if (key && organizationId) void this.reload(generation, organizationId);
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (
        !event ||
        !/^(pedagora\.(catalog|organization\.training-site|training\.cohort)\.)/.test(
          event.typeKey,
        )
      )
        return;
      untracked(() => {
        if (this.workspace.remoteWorkspaceLoaded()) void this.reload();
      });
    });
  }

  async reload(
    generation = this.generation,
    organizationId = this.catalogOrganizationId(),
  ): Promise<void> {
    const key = this.catalogKey();
    if (!key || !organizationId || organizationId !== this.catalogOrganizationId()
        || generation !== this.generation) return;
    const request = ++this.request;
    const isCurrent = () => generation === this.generation && request === this.request
      && key === this.catalogKey();
    this.loading.set(true);
    try {
      // Even a platform role in a tenant workspace needs an explicitly scoped
      // catalogue. Do not infer cross-tenant access from a role name.
      const rows = await this.api.list(organizationId);
      if (!isCurrent()) return;
      this.programsSignal.set((rows ?? []).map((item) => this.map(item))
        .filter(item => item.canViewWithoutOffering || item.siteIds.length > 0));
      this.snapshotKey.set(key);
      this.remoteLoaded.set(true);
      this.loadError.set(false);
    } catch {
      if (isCurrent()) {
        this.snapshotKey.set(null);
        this.programsSignal.set([]);
        this.remoteLoaded.set(false);
        this.loadError.set(true);
        this.notifications.error("programs.real.loadError", "/formations");
      }
    } finally {
      if (isCurrent()) this.loading.set(false);
    }
  }

  retry(): void {
    void this.reload();
  }

  async create(value: ProgramFormValue): Promise<boolean> {
    const key = this.catalogKey();
    if (!key) return false;
    const siteId = this.workspace.site()?.apiId;
    const isCurrent = () => key === this.catalogKey();
    let createdId = "";
    try {
      const created = await this.api.create({
        familyCode: this.familyFor(value.category),
        code: this.text(value.code).trim(),
        name: this.text(value.name).trim(),
        descriptionKey: this.text(value.description).trim(),
        referenceVersion: this.text(value.referenceVersion).trim(),
        icon: this.iconFor(value.category),
        durationHours: this.number(value.durationHours),
        status: this.status(value.status),
        enabledModules: Array.isArray(value.enabledModules) ? value.enabledModules : [],
        externalKey: null,
        responsibleTrainerAuthGateUserId: this.nullableText(value.responsibleTrainerAuthGateUserId),
        responsibleTrainerDisplayName: this.nullableText(value.responsibleTrainerDisplayName),
      });
      createdId = this.text(created?.id);
      if (!createdId) throw new Error("Missing persisted program identifier");
      if (!isCurrent()) return true; // The POST was committed in the previous workspace.
      const mapped = this.map(created);
      if (this.snapshotKey() === key && (mapped.canViewWithoutOffering || mapped.siteIds.length > 0)) {
        this.programsSignal.update(items => items.some(item => item.apiId === createdId)
          ? items : [...items, mapped]);
      }
    } catch {
      this.notifications.error("programs.real.saveError", "/formations");
      return false;
    }

    // Separate API commands. Once CREATE succeeded, never report that the
    // program was not created: recover by reloading, not by resubmitting POST.
    let followUpFailed = false;
    const requestedResponsible = this.text(value.responsibleTrainerAuthGateUserId).trim();
    if (requestedResponsible) {
      try {
        await this.api.assignResponsible(createdId, requestedResponsible);
      } catch { followUpFailed = true; }
    }
    if (!isCurrent()) return true;
    // Use the site selected when creation began, not the site selected while
    // the POST was in flight. Never follow up in a different organization.
    if (siteId) {
      try {
        await this.api.setOffering(createdId, siteId, true);
      } catch { followUpFailed = true; }
    }
    if (!isCurrent()) return true;
    try {
      await this.workspace.reload();
      if (!isCurrent()) return true;
      await this.reload();
      if (!isCurrent()) return true;
      // The backend provisions the initial referential with the program.
      // Refresh its API-backed store before the creation workflow completes.
      const referentialsLoaded = await this.referentials.reload();
      if (!referentialsLoaded) followUpFailed = true;
      if (this.workspace.remoteWorkspaceError() || this.loadError()) followUpFailed = true;
    } catch { followUpFailed = true; }
    if (isCurrent() && followUpFailed) this.notifications.error("s03.partialProgramCreated", "/formations");
    return true;
  }

  async update(id: string, value: ProgramFormValue): Promise<boolean> {
    const key = this.catalogKey();
    const current = this.programs().find((item) => item.id === id);
    if (!key || !current) {
      this.notifications.error("programs.real.saveError", `/formations/${id}`);
      return false;
    }

    let saved: ProgramApiDto;
    try {
      saved = await this.api.update(current.apiId, {
        familyCode: current.category === value.category
          ? current.familyCode : this.familyFor(value.category),
        name: this.text(value.name).trim(),
        descriptionKey: this.text(value.description).trim(),
        referenceVersion: this.text(value.referenceVersion).trim(),
        icon: current.category === value.category
          ? current.icon : this.iconFor(value.category),
        durationHours: this.number(value.durationHours),
        status: this.status(value.status),
        enabledModules: Array.isArray(value.enabledModules) ? value.enabledModules : [],
        responsibleTrainerAuthGateUserId: this.nullableText(value.responsibleTrainerAuthGateUserId),
        responsibleTrainerDisplayName: this.nullableText(value.responsibleTrainerDisplayName),
      });
    } catch {
      this.notifications.error("programs.real.saveError", `/formations/${id}`);
      return false;
    }

    // From here the UPDATE is committed. A secondary command or refresh
    // must not turn a successful PUT into an apparent failure (and retry).
    if (key !== this.catalogKey()) return true;
    let followUpFailed = false;
    const nextResponsible = this.text(value.responsibleTrainerAuthGateUserId).trim();
    const previousResponsible = this.text(current.responsibleTrainerAuthGateUserId).trim();
    const mapped = this.map(saved);
    if (nextResponsible !== previousResponsible) {
      if (!nextResponsible) {
        followUpFailed = true;
      } else {
        try {
          await this.api.assignResponsible(current.apiId, nextResponsible);
          mapped.responsibleTrainerAuthGateUserId = nextResponsible;
          mapped.responsibleTrainerDisplayName = this.text(value.responsibleTrainerDisplayName);
          mapped.responsibleTrainerActive = true;
        } catch {
          followUpFailed = true;
        }
      }
    }
    if (key !== this.catalogKey()) return true;
    this.programsSignal.update((items) => items.map((item) => item.apiId === current.apiId
      ? {
          ...mapped,
          // The update response is not a scoped catalogue response. Retain the
          // previous server grant until the authoritative GET completes.
          canViewWithoutOffering: item.canViewWithoutOffering,
          siteIds: mapped.siteIds.length ? mapped.siteIds : item.siteIds,
          referenceVersion: mapped.referenceVersion || item.referenceVersion,
        }
      : item,
    ));
    try {
      await this.reload();
      if (key !== this.catalogKey()) return true;
      await this.workspace.reload();
      if (this.workspace.remoteWorkspaceError() || this.loadError()) followUpFailed = true;
    } catch {
      followUpFailed = true;
    }
    if (key === this.catalogKey() && followUpFailed)
      this.notifications.error("programs.real.workspaceError", `/formations/${id}`);
    return true;
  }

  async changeStatus(id: string, target: ProgramCatalogStatus, onError?: (key: string) => void): Promise<boolean> {
    const key = this.catalogKey();
    const current = this.programs().find(item => item.id === id);
    if (!key || !current?.apiId || current.status === target) return false;
    try {
      const saved = await this.api.changeStatus(current.apiId, target);
      if (key !== this.catalogKey()) return true;
      const mapped = this.map(saved);
      this.programsSignal.update(items => items.map(item => item.apiId === current.apiId
        ? { ...item, status: mapped.status } : item));
      await this.refreshAfterWrite(`/formations/${id}`, key);
      return true;
    } catch (error: any) {
      const code = apiErrorCode(error);
      if (key !== this.catalogKey()) return false;
      if (target === "active" && code === "BILLING_QUOTA_PROGRAMS") {
        await this.upgradeNavigation.handle("programs", code, () => key === this.catalogKey());
        return false;
      }
      const messageKey = code ? `backendErrors.${code}` : "programs.real.saveError";
      this.notifications.error(messageKey, `/formations/${id}`);
      onError?.(messageKey);
      return false;
    }
  }

  async delete(id: string): Promise<boolean> {
    const key = this.catalogKey();
    const current = this.programs().find((item) => item.id === id);
    if (!key || !current?.apiId) return false;
    try {
      await this.api.delete(current.apiId);
    } catch (error: any) {
      const code = typeof error?.error?.code === "string"
        ? error.error.code
        : typeof error?.code === "string" ? error.code : "";
      this.notifications.error(
        code ? `backendErrors.${code}` : "programs.real.deleteError", "/formations",
      );
      return false;
    }

    if (key !== this.catalogKey()) return true;
    this.programsSignal.update((items) => items.filter((item) => item.apiId !== current.apiId));
    await this.refreshAfterWrite("/formations", key);
    return true;
  }

  async toggleSite(programId: string, siteId: string): Promise<boolean> {
    const key = this.catalogKey();
    const program = this.programs().find((item) => item.id === programId);
    const site = this.workspace.sites().find((item) => item.id === siteId);
    if (!key || !program || !site?.apiId) {
      this.notifications.error("programs.real.offeringError", `/formations/${programId}`);
      return false;
    }
    const enabled = !program.siteIds.includes(siteId);
    try {
      await this.api.setOffering(program.apiId, site.apiId, enabled);
    } catch {
      this.notifications.error("programs.real.offeringError", `/formations/${programId}`);
      return false;
    }

    if (key !== this.catalogKey()) return true;
    this.programsSignal.update((items) => items.map((item) => item.apiId === program.apiId
      ? {
          ...item,
          siteIds: enabled
            ? [...new Set([...item.siteIds, siteId])]
            : item.siteIds.filter((id) => id !== siteId),
        }
      : item,
    ).filter(item => item.apiId !== program.apiId || item.canViewWithoutOffering || item.siteIds.length > 0));
    await this.refreshAfterWrite(`/formations/${programId}`, key);
    return true;
  }

  /** A completed API mutation is not rolled back by a failed workspace refresh. */
  private async refreshAfterWrite(path: string, key: string): Promise<void> {
    if (key !== this.catalogKey()) return;
    try {
      await this.workspace.reload();
      if (key !== this.catalogKey()) return;
      await this.reload();
      if (key === this.catalogKey() && (this.workspace.remoteWorkspaceError() || this.loadError()))
        this.notifications.error("programs.real.workspaceError", path);
    } catch {
      if (key === this.catalogKey()) this.notifications.error("programs.real.workspaceError", path);
    }
  }

  private map(item: ProgramApiDto): ProgramCatalogItem {
    const id = this.text(item?.key);
    const siteIds = Array.isArray(item?.siteKeys)
      ? item.siteKeys.filter((siteId): siteId is string => typeof siteId === "string")
      : [];
    const cohorts = this.workspace
      .sites()
      .filter((site) => siteIds.includes(site.id))
      .flatMap((site) =>
        this.workspace
          .siteCohorts(site.id)
          .filter((cohort) => cohort.programId === id),
      );

    return {
      id,
      apiId: this.text(item?.id),
      code: this.text(item?.code),
      name: this.text(item?.name),
      familyCode: this.text(item?.familyCode),
      category: this.categoryForApi(item),
      icon: this.text(item?.icon),
      description: this.text(item?.descriptionKey),
      referenceVersion: this.text(item?.referenceVersion),
      durationHours: this.number(item?.durationHours),
      enabledModules: Array.isArray(item?.enabledModules)
        ? (item.enabledModules.filter((module): module is ProgramCatalogItem["enabledModules"][number] => typeof module === "string") as ProgramCatalogItem["enabledModules"])
        : [],
      siteIds,
      // Missing metadata (e.g. UI deployed before the API) is fail-closed.
      canViewWithoutOffering: item?.canViewWithoutOffering === true,
      status: this.status(item?.status),
      students: cohorts.reduce(
        (sum, cohort) => sum + this.number(cohort.studentCount),
        0,
      ),
      trainers: 0,
      activeCohorts: cohorts.filter((cohort) => cohort.status === "active").length,
      successRate: 0,
      responsibleTrainerAuthGateUserId: this.text(item?.responsibleTrainerAuthGateUserId),
      responsibleTrainerDisplayName: this.text(item?.responsibleTrainerDisplayName),
      responsibleTrainerActive: !!item?.responsibleTrainerActive,
    };
  }

  /** Keep historic API family codes compatible with the form's category values. */
  private categoryForApi(item: ProgramApiDto): string {
    const familyCode = this.text(item?.familyCode).trim().toUpperCase();
    if (familyCode === "EMERGENCY_MEDICAL") return "ambulance";
    if (familyCode === "FIRST_AID") return "first-aid";
    const category = this.text(item?.category);
    if (category === "emergency-medical") return "ambulance";
    if (category === "first_aid") return "first-aid";
    return category;
  }

  private familyFor(category: string): string {
    const families: Record<string, string> = {
      teacher: "ROAD_EDUCATION",
      motorcycle: "MOTORCYCLE",
      "heavy-vehicle": "HEAVY_VEHICLE",
      "passenger-transport": "PASSENGER_TRANSPORT",
      ambulance: "EMERGENCY_MEDICAL",
      "first-aid": "FIRST_AID",
      custom: "CUSTOM",
    };
    if (!families[category]) throw new Error("Unsupported program family");
    return families[category];
  }

  private iconFor(category: string): string {
    return (
      {
        teacher: "ph-steering-wheel",
        motorcycle: "ph-motorcycle",
        "heavy-vehicle": "ph-truck",
        "passenger-transport": "ph-bus",
        ambulance: "ph-ambulance",
        "first-aid": "ph-first-aid-kit",
        custom: "ph-pencil-simple",
      } as Record<string, string>
    )[category] ?? "";
  }

  private nullableText(value: unknown): string | null {
    const text = this.text(value).trim();
    return text || null;
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }

  private number(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }

  private status(value: unknown): ProgramCatalogStatus {
    return value === "draft" || value === "inactive" ? value : "active";
  }
}
