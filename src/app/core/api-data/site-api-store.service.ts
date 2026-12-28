import { routeSiteLimit } from "../../features/billing/site-upgrade";
import { Router } from "@angular/router";
import { BillingFeedback } from "../../features/billing/billing-feedback";
import { HttpClient } from "@angular/common/http";
import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { firstValueFrom } from "rxjs";
import { apiErrorCode } from "../errors/api-error-code";
import { environment } from "../../environments/environment";
import type { SiteFormValue, SiteProfile } from "../models/sites.models";
import { ApplicationNotificationService } from "../notifications/application-notification.service";
import { ReportingApiService } from "../reporting/reporting-api.service";
import type { SiteDashboard } from "../reporting/reporting.models";
import { RealtimeService } from "../realtime/realtime.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";

@Injectable({ providedIn: "root" })
export class SiteApiStoreService {
  private readonly router = inject(Router);
  private readonly billing = inject(BillingFeedback);
  private readonly http = inject(HttpClient);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly reporting = inject(ReportingApiService);
  private readonly realtime = inject(RealtimeService);
  private readonly notifications = inject(ApplicationNotificationService);
  private readonly reports = signal<Record<string, SiteDashboard>>({});

  readonly loading = signal(false);
  readonly error = signal(false);
  readonly saveError = signal<string | null>(null);
  private generation = 0;
  private request = 0;

  readonly sites = computed<SiteProfile[]>(() =>
    this.workspace.administrativeSites().map((site) => {
      const report = this.reports()[site.id];
      const cohorts = this.workspace.siteCohorts(site.id);
      const fallbackStudents = cohorts.reduce(
        (sum, cohort) => sum + this.number(cohort.studentCount),
        0,
      );
      const fallbackActiveCohorts = cohorts.filter(
        (cohort) => cohort.status === "active",
      ).length;

      return {
        id: this.text(site.id),
        apiId: this.text(site.apiId),
        organizationId: this.text(site.organizationId),
        code: this.text(site.code),
        name: this.text(site.name),
        city: this.text(site.city),
        address: this.text(site.address),
        postalCode: this.text(site.postalCode),
        phone: this.text(site.phone),
        email: this.text(site.email),
        manager: this.text(site.manager),
        managerAuthGateUserId: site.managerAuthGateUserId ?? null,
        status: site.status === "attention" ? "attention" : site.active ? "active" : "inactive",
        students: this.number(report?.learners, fallbackStudents),
        trainers: this.number(site.trainers),
        programs: this.workspace.sitePrograms(site.id).length,
        activeCohorts: this.number(report?.activeCohorts, fallbackActiveCohorts),
        attendanceRate: this.number(report?.attendanceRate),
        successRate: this.number(report?.certificationSuccessRate),
        rooms: this.number(site.rooms),
        vehicles: this.number(site.vehicles),
        alerts: this.number(site.alerts),
      };
    }),
  );

  constructor() {
    void this.realtime.start().catch(() => undefined);

    effect(() => {
      const sites = this.workspace
        .administrativeSites()
        .map((site) => ({ id: this.text(site.id), apiId: this.text(site.apiId) }))
        .filter((site) => site.apiId.length > 0);
      const ready = this.workspace.remoteWorkspaceLoaded();
      const generation = ++this.generation;
      this.reports.set({});
      this.error.set(false);
      if (ready) void this.refresh(sites, generation);
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (
        !event ||
        !/^(pedagora\.(organization|catalog|training|learning|certification|workplace)\.)/.test(
          event.typeKey,
        )
      )
        return;
      untracked(() => {
        if (this.workspace.remoteWorkspaceLoaded()) void this.refresh();
      });
    });
  }

  async refresh(
    sites = this.workspace
      .administrativeSites()
      .map((site) => ({ id: this.text(site.id), apiId: this.text(site.apiId) }))
      .filter((site) => site.apiId.length > 0),
    generation = this.generation,
  ): Promise<void> {
    const request = ++this.request;
    this.loading.set(true);

    try {
      const results = await Promise.allSettled(
        sites.map((site) => firstValueFrom(this.reporting.siteDashboard(site.apiId))),
      );
      if (generation !== this.generation || request !== this.request) return;

      const reports: Record<string, SiteDashboard> = {};
      results.forEach((result, index) => {
        if (
          result.status === "fulfilled" &&
          this.text(result.value.siteId).toLowerCase() ===
            sites[index].apiId.toLowerCase()
        )
          reports[sites[index].id] = result.value;
      });

      const failed = results.some((result) => result.status === "rejected");
      this.reports.set(reports);
      this.error.set(failed);
      if (failed)
        this.notifications.error("sites.real.metricsError", "/etablissements");
    } finally {
      if (generation === this.generation && request === this.request)
        this.loading.set(false);
    }
  }

  private async siteQuota(error: unknown, orgId: string | undefined): Promise<boolean> {
    if (apiErrorCode(error) !== "BILLING_QUOTA_SITES") return false;
    const sameCentre = () => !!orgId && orgId === this.workspace.organization()?.apiId;
    const result = await routeSiteLimit(sameCentre,
      async () => (await firstValueFrom(this.http.get<{owner:boolean}>(
        environment.apiBaseUrl.replace(/\/$/, "") + "/api/v1/billing/access"))).owner === true,
      () => this.router.navigate(["/abonnement"], {queryParams:{quota:"sites"}}));
    if (result === "opened" && this.billing.issue() === "BILLING_QUOTA_SITES") this.billing.issue.set("");
    if (result === "contact") this.saveError.set("BILLING_QUOTA_SITES");
    return true;
  }

  private fieldSaveError(error: unknown): string | null {
    const code = apiErrorCode(error);
    return ["SITE_CODE_REQUIRED", "SITE_CODE_INVALID", "SITE_NAME_REQUIRED", "SITE_CITY_REQUIRED", "SITE_ADDRESS_REQUIRED", "SITE_POSTAL_CODE_REQUIRED", "SITE_PHONE_REQUIRED", "SITE_EMAIL_REQUIRED", "SITE_MANAGER_ID_REQUIRED", "SITE_MANAGER_REQUIRED", "SITE_MANAGER_MEMBER_REQUIRED", "SITE_MANAGER_DIRECTION_REQUIRED", "SITE_CODE_ALREADY_EXISTS", "ORGANIZATION_EMAIL_INVALID", "ORGANIZATION_PHONE_INVALID", "ORGANIZATION_POSTAL_CODE_INVALID", "SITE_STATUS_INVALID", "VALIDATION_MAX_LENGTH"].includes(code) ? `errors.${code}` : null;
  }

  async create(organizationId: string, value: SiteFormValue): Promise<boolean> {
    this.saveError.set(null);
    const activeCentre = this.workspace.organization()?.apiId;
    try {
      // The active context is authoritative for a creation. Filtering the
      // organizations list here can incorrectly reject a valid selected org
      // before the POST is issued (notably after switching AuthGate context).
      const org = this.workspace.organization();
      if (!org?.apiId || org.id !== organizationId) {
        this.saveError.set("sites.validation.save.context");
        return false;
      }

      await firstValueFrom(
        this.http.post(
          `${environment.apiBaseUrl}/api/v1/organizations/${org.apiId}/sites`,
          {
            code: this.text(value.code).trim(),
            name: this.text(value.name).trim(),
            city: this.text(value.city).trim(),
            address: this.text(value.address).trim(),
            postalCode: this.text(value.postalCode).trim(),
            phone: this.text(value.phone).trim(),
            email: this.text(value.email).trim(),
            manager: this.text(value.manager).trim(),
            managerAuthGateUserId: value.managerAuthGateUserId || null,
            status: value.status || "active",
            externalKey: null,
          },
        ),
      );

    } catch (error: unknown) {
      if (await this.siteQuota(error, activeCentre)) return false;
      const failure = error as { status?: number; error?: { code?: string } };
      const status = failure?.status;
      const errorKey = this.fieldSaveError(error) ?? (apiErrorCode(error) === "ORGANIZATION_ONBOARDING_REQUIRED"
        ? "errors.ORGANIZATION_ONBOARDING_REQUIRED"
        : status === 400 || status === 422
        ? "sites.validation.save.invalid"
        : status === 401 || status === 403
          ? "sites.validation.save.forbidden"
          : status === 409
            ? "sites.validation.save.conflict"
            : "sites.validation.save.unavailable");
      this.saveError.set(errorKey);
      // Do not log request payloads, credentials, or personal data.
      console.error("Site creation failed", { httpStatus: status ?? null, code: failure?.error?.code ?? null });
      this.notifications.error(errorKey, "/etablissements");
      return false;
    }
    await this.refreshAfterWrite("/etablissements");
    return true;
  }

  async update(id: string, value: SiteFormValue): Promise<boolean> {
    this.saveError.set(null);
    const activeCentre = this.workspace.organization()?.apiId;
    try {
      const site = this.workspace.administrativeSites().find((item) => item.id === id);
      const org = this.workspace
        .organizations()
        .find((item) => item.id === site?.organizationId);
      if (!site?.apiId || !org?.apiId) throw new Error("No accessible site");

      await firstValueFrom(
        this.http.put(
          `${environment.apiBaseUrl}/api/v1/organizations/${org.apiId}/sites/${site.apiId}`,
          {
            code: this.text(value.code).trim(),
            name: this.text(value.name).trim(),
            city: this.text(value.city).trim(),
            address: this.text(value.address).trim(),
            postalCode: this.text(value.postalCode).trim(),
            phone: this.text(value.phone).trim(),
            email: this.text(value.email).trim(),
            manager: this.text(value.manager).trim(),
            managerAuthGateUserId: value.managerAuthGateUserId || null,
            status: value.status || "active",
          },
        ),
      );

    } catch (error: unknown) {
      if (await this.siteQuota(error, activeCentre)) return false;
      const key = this.fieldSaveError(error) ?? "sites.real.saveError";
      this.saveError.set(key);
      this.notifications.error(key, `/etablissements/${id}`);
      return false;
    }
    await this.refreshAfterWrite(`/etablissements/${id}`);
    return true;
  }

  async delete(id: string): Promise<boolean> {
    const site = this.workspace.administrativeSites().find((item) => item.id === id);
    const org = this.workspace.organizations().find((item) => item.id === site?.organizationId);
    if (!site?.apiId || !org?.apiId) return false;
    try {
      await firstValueFrom(this.http.delete<void>(`${environment.apiBaseUrl}/api/v1/organizations/${org.apiId}/sites/${site.apiId}`));
    } catch (error: any) {
      const code = typeof error?.error?.code === "string" ? error.error.code : typeof error?.code === "string" ? error.code : "";
      this.notifications.error(code ? `backendErrors.${code}` : "sites.real.deleteError", "/etablissements");
      return false;
    }
    await this.refreshAfterWrite("/etablissements");
    return true;
  }

  /** A completed write is never reported as failed because a subsequent GET fails. */
  private async refreshAfterWrite(path: string): Promise<void> {
    try {
      await this.workspace.reload();
      if (this.workspace.remoteWorkspaceError())
        this.notifications.error("sites.real.workspaceError", path);
    } catch {
      this.notifications.error("sites.real.workspaceError", path);
    }
  }

  byId(id: string): SiteProfile | undefined {
    return this.sites().find((site) => site.id === id);
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }

  private number(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  }
}
