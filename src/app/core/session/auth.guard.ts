import { HttpClient } from "@angular/common/http";
import { environment } from "../../environments/environment";
import { inject } from "@angular/core";
import { OidcApplicationSessionService } from "../oidc/oidc-application-session.service";
import { CanActivateFn, Router } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { AuthRefreshService } from "./auth-refresh.service";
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
      queryParams: { returnUrl: safeReturnUrl(state.url, '/accueil') },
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
  const verify = async (): Promise<boolean> => {
    if (tokens.isOidc() || !session.hasValidToken()) return false;
    if (environment.authMode !== "oidc") return true;
    const identity = session.session();
    const candidate = tokens.accessToken();
    const rejectCandidate = (): false => {
      if (!tokens.isOidc() && tokens.accessToken() === candidate) {
        session.disconnect();
        tokens.clear();
      }
      return false;
    };
    try {
      const verified = await firstValueFrom(http.get<{ userId: string; organizationId: string; roles: string[]; permissions: string[] }>(`${environment.apiBaseUrl}/api/v1/me`));
      const current = session.session();
      if (tokens.isOidc() || tokens.accessToken() !== candidate || current?.userId !== identity?.userId || current?.organizationId !== identity?.organizationId)
        return false;
      return session.applyVerifiedLegacyContext(verified) || rejectCandidate();
    } catch { return rejectCandidate(); }
  };
  if (session.hasValidToken()) {
    return await verify() ? true : router.createUrlTree(["/connexion"], { queryParams: { returnUrl: safeReturnUrl(state.url, "/accueil"), legacyContextUnavailable: "1" } });
  }

  if (tokens.getRefreshToken()) {
    try {
      await firstValueFrom(inject(AuthRefreshService).refreshAccessToken());
      if (await verify()) return true;
    } catch {
      // The refresh service already clears invalid credentials.
    }
  }

  if (!tokens.isOidc() && !session.hasValidToken()) {
    session.disconnect();
    tokens.clear();
  }
  return router.createUrlTree(["/connexion"], { queryParams: { returnUrl: safeReturnUrl(state.url, "/accueil") } });
};
