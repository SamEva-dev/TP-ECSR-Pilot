import { HttpClient } from "@angular/common/http";
import { environment } from "../../environments/environment";
import { inject } from "@angular/core";
import { OidcApplicationSessionService } from "../oidc/oidc-application-session.service";
import { CanActivateFn, Router } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { AuthRefreshService, isTemporarySessionFailure } from "./auth-refresh.service";
import { AuthTokenStore } from "./auth-token.store";
import { SessionService } from "./session.service";
import { safeReturnUrl } from "../auth-contract/auth-return-url";

export const authGuard: CanActivateFn = async (_route, state) => {
  const oidc = inject(OidcApplicationSessionService);
  const oidcRouter = inject(Router);
  if (inject(AuthTokenStore).isOidc()) {
    const tokens = inject(AuthTokenStore);
    const accepted = await oidc.ensureReady();
    if (accepted && tokens.isOidc()) return true;
    if (tokens.isOidc() && await oidc.resumeAfterReload(state.url)) return false;
    return oidcRouter.createUrlTree(['/connexion'], {
      queryParams: { returnUrl: safeReturnUrl(state.url, '/accueil'),
        ...(oidc.sessionExpired() ? { sessionExpired: '1' } : {}) },
    });
  }
  const session = inject(SessionService);
  const tokens = inject(AuthTokenStore);
  const router = inject(Router);

  // A default legacy context token is not an explicit workspace choice.
  if (tokens.isWorkspaceSelectionPending()) {
    return router.createUrlTree(["/choisir-espace"], {
      queryParams: { returnUrl: safeReturnUrl(state.url, "/accueil") },
    });
  }

  const http = inject(HttpClient);
  type Verdict = "ready" | "denied" | "unavailable" | "changed";
  const verify = async (mayRecheck = true): Promise<Verdict> => {
    if (tokens.isOidc() || tokens.isWorkspaceSelectionPending() || !session.hasValidToken()) return "changed";
    const identity = session.session();
    const candidate = tokens.accessToken();
    const sameIdentity = () => {
      const current = session.session();
      return !tokens.isOidc() && !tokens.isWorkspaceSelectionPending() && !!identity && !!current &&
        current.userId === identity.userId && current.organizationId === identity.organizationId;
    };
    const rejectCandidate = (): Verdict => {
      if (!sameIdentity() || tokens.accessToken() !== candidate) return "changed";
      session.disconnect();
      tokens.clear();
      return "denied";
    };
    try {
      const verified = await firstValueFrom(http.get<{ userId: string; organizationId: string; roles: string[]; permissions: string[] }>(`${environment.apiBaseUrl}/api/v1/me`));
      if (!sameIdentity()) return "changed";
      // A 401-triggered rotation in the interceptor may have replaced the token
      // while /me was in flight. Reverify once under the current credential,
      // never accept a result bound to an earlier credential or workspace.
      if (tokens.accessToken() !== candidate) return mayRecheck ? verify(false) : "changed";
      return session.applyVerifiedLegacyContext(verified) ? "ready" : rejectCandidate();
    } catch (error) {
      if (!sameIdentity()) return "changed";
      if (tokens.accessToken() !== candidate) return mayRecheck ? verify(false) : "changed";
      const status = (error as {status?: number} | null)?.status;
      return status === 401 || status === 403 ? rejectCandidate() : "unavailable";
    }
  };
  const destination = (verdict: Verdict) => {
    if (verdict === "ready") return true;
    // Fail closed on the requested route, without abandoning the currently
    // mounted route/form or erasing credentials on a transport failure.
    if ((verdict === "unavailable" || verdict === "changed") && router.navigated) return false;
    return router.createUrlTree(["/connexion"], {queryParams: {
      returnUrl: safeReturnUrl(state.url, "/accueil"),
      ...(verdict === "unavailable" || verdict === "denied" ? {legacyContextUnavailable: "1"} : {}),
    }});
  };
  if (session.hasValidToken()) return destination(await verify());

  if (tokens.getRefreshToken()) {
    try {
      await firstValueFrom(inject(AuthRefreshService).refreshAccessToken());
      return destination(await verify());
    } catch (error) {
      if (isTemporarySessionFailure(error)) return destination("unavailable");
      // Refresh failures from a superseded operation must not clear a new session.
      if (tokens.isOidc() || session.hasValidToken() || tokens.isWorkspaceSelectionPending()) return destination("changed");
      // The refresh service clears the credential only for a definitive failure.
      if (tokens.getRefreshToken()) return destination("changed");
    }
  }
  if (!tokens.isOidc() && !session.hasValidToken()) {
    session.disconnect();
    tokens.clear();
  }
  return router.createUrlTree(["/connexion"], { queryParams: { returnUrl: safeReturnUrl(state.url, "/accueil") } });
};
