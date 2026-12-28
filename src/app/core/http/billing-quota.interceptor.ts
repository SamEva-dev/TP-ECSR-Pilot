import { HttpClient, type HttpInterceptorFn } from "@angular/common/http";
import { inject } from "@angular/core";
import { Router } from "@angular/router";
import { catchError, firstValueFrom, from, switchMap, throwError } from "rxjs";
import { environment } from "../../environments/environment";
import { apiErrorCode } from "../errors/api-error-code";
import { SessionService } from "../session/session.service";
import { BillingFeedback } from "../../features/billing/billing-feedback";
import { previewFor, quotaReason, upgradeTarget } from "../../features/billing/quota-policy";
import { routeSiteLimit } from "../../features/billing/site-upgrade";

const root = environment.apiBaseUrl.replace(/\/+$/, "") + "/api/v1";

export const billingQuotaInterceptor: HttpInterceptorFn = (req,next) => {
  if (!req.url.startsWith(root+"/") || !["POST","PUT","PATCH","DELETE"].includes(req.method)) return next(req);
  const path = req.url.slice(root.length).split("?")[0]!.replace(/\/+$/, "");
  if (/^\/(billing|oidc|session|public|me)(\/|$)/.test(path) || path.startsWith("/access/invitations/")) return next(req);
  const session=inject(SessionService);
  const actor=session.session();
  if (!actor?.organizationId || !actor.userId) return next(req);
  const current=()=>session.session()?.organizationId===actor.organizationId && session.session()?.userId===actor.userId;
  const http=inject(HttpClient), router=inject(Router), feedback=inject(BillingFeedback);
  const preview=previewFor(req.method,path,req.body);
  const send=()=>next(req);
  const operation=preview
    ? http.post<{allowed:boolean;organizationId:string}>(root+"/billing/preflight",preview).pipe(
        switchMap(result=>result?.allowed===true && current() &&
          result.organizationId?.toLowerCase()===actor.organizationId?.toLowerCase()
            ? send() : throwError(()=>({status:409,code:"BILLING_CONTEXT_CHANGED"}))))
    : send();
  return operation.pipe(catchError((err:unknown)=>{
    const code=apiErrorCode(err);
    const metric=quotaReason(code);
    const expired=code==="BILLING_QUOTA_EXPIRED";
    const upgrade=code==="BILLING_UPGRADE_REQUIRED" && !path.startsWith("/certification/");
    if ((!metric && !expired && !upgrade) || !current()) return throwError(()=>err);
    const queryParams=metric ? upgradeTarget(metric,preview?.amount ?? 1)
      : {quota:expired?"expired":"feature",plan:"business"};
    const navigation=routeSiteLimit(current,
      async()=> (await firstValueFrom(http.get<{owner:boolean}>(root+"/billing/access"))).owner===true,
      ()=>router.navigate(["/abonnement"],{queryParams}));
    return from(navigation).pipe(switchMap(result=>{
      if (result==="opened" && feedback.issue()===code) feedback.issue.set("");
      if (result==="contact" && current()) feedback.issue.set(code);
      // Remain an error. Success handlers must never clear forms or log an invitation.
      return throwError(()=>err);
    }));
  }));
};
