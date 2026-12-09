import { Injectable, effect, inject, signal } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { environment } from "../../environments/environment";
import { AccessPolicyService } from "./access-policy.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";
import { SessionService } from "../session/session.service";

@Injectable({ providedIn: "root" })
export class StatisticsModuleAvailabilityService {
  private readonly http = inject(HttpClient);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly access = inject(AccessPolicyService);
  private readonly session = inject(SessionService);
  private readonly allowedUser = signal("");
  private readonly allowedOrganization = signal("");
  readonly available = this.allowedOrganization.asReadonly();
  private sequence = 0;

  constructor() {
    effect(() => {
      const id = this.session.session()?.organizationId ?? "";
      void this.refresh(id);
    });
  }

  async check(organizationId = this.session.session()?.organizationId ?? ""): Promise<boolean> {
    // The verified session is available before asynchronous workspace hydration on F5.
    const user = this.session.session();
    if (!user?.userId || !organizationId || user.organizationId !== organizationId || !this.access.can("statistics.view")) return false;
    try {
      const status = await firstValueFrom(this.http.get<{ enabled: boolean }>(
        `${environment.apiBaseUrl}/api/v1/reporting/organizations/${encodeURIComponent(organizationId)}/modules/statistics/status`,
      ));
      const current = this.session.session();
      return current?.userId === user.userId && current.organizationId === organizationId
        && this.access.can("statistics.view") && status?.enabled === true;
    } catch {
      return false; // An unavailable API is not a reason to grant access.
    }
  }

  async refresh(organizationId = this.session.session()?.organizationId ?? ""): Promise<void> {
    const seq = ++this.sequence;
    const subject = this.session.session()?.userId ?? "";
    this.allowedOrganization.set("");
    this.allowedUser.set("");
    const allowed = await this.check(organizationId);
    if (seq === this.sequence && this.session.session()?.organizationId === organizationId &&
        this.session.session()?.userId === subject) {
      this.allowedUser.set(allowed ? subject : "");
      this.allowedOrganization.set(allowed ? organizationId : "");
    }
  }

  isEnabledForCurrentOrganization(): boolean {
    const id = this.workspace.organization()?.apiId ?? "";
    return !!id && this.allowedOrganization() === id &&
      this.allowedUser() === this.session.session()?.userId &&
      this.session.session()?.organizationId === id && this.access.can("statistics.view");
  }
}
