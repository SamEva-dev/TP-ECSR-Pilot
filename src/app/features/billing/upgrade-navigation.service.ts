import { Injectable, inject } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { environment } from "../../environments/environment";
import { BillingFeedback } from "./billing-feedback";
import { routeSiteLimit } from "./site-upgrade";
import { upgradeParams, upgradeReason } from "./upgrade-reason";

@Injectable({ providedIn: "root" })
export class UpgradeNavigationService {
  private readonly feedback = inject(BillingFeedback);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  async handle(action: "certification" | "programs", code: string, isCurrent: () => boolean) {
    const reason = upgradeReason(action, code);
    if (!reason) return "unhandled" as const;
    const result = await routeSiteLimit(isCurrent,
      async () => (await firstValueFrom(this.http.get<{owner:boolean}>(
        environment.apiBaseUrl.replace(/\/$/, "") + "/api/v1/billing/access"))).owner === true,
      () => this.router.navigate(["/abonnement"], {queryParams: upgradeParams(reason)}));
    if (result === "opened" && this.feedback.issue() === code) this.feedback.issue.set("");
    if (result === "contact" && isCurrent()) this.feedback.issue.set(code);
    return result;
  }
}
