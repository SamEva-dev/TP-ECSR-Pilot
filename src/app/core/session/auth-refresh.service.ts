import { HttpBackend, HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import {
  Observable,
  catchError,
  finalize,
  map,
  shareReplay,
  throwError,
} from "rxjs";
import { environment } from "../../environments/environment";
import { AuthTokenStore } from "./auth-token.store";
import { SessionService } from "./session.service";

/** Transport failures are not evidence that the refresh credential was revoked.
 * Never automatically replay an ambiguous refresh exchange: the server may have
 * rotated the credential before the response was lost. */
export function isTemporarySessionFailure(error: unknown): boolean {
  const status = (error as {status?: unknown} | null)?.status;
  return status === 0 || status === 408 || status === 429 ||
    (typeof status === "number" && status >= 500 && status <= 599);
}

interface RefreshTokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  passwordChangeRequired: boolean;
  passwordChangeBeforeUtc: string | null;
}

@Injectable({ providedIn: "root" })
export class AuthRefreshService {
  private readonly tokens = inject(AuthTokenStore);
  private readonly session = inject(SessionService);
  private readonly http = new HttpClient(inject(HttpBackend));
  private inFlight: { refreshToken: string; accessToken: string | null; result: Observable<string> } | null = null;

  refreshAccessToken(): Observable<string> {
    const refreshToken = this.tokens.getRefreshToken();
    if (!refreshToken) {
      return throwError(() => new Error("REFRESH_TOKEN_MISSING"));
    }

    const rememberMe = this.tokens.rememberMe();
    const accessToken = this.tokens.accessToken();
    if (this.inFlight?.refreshToken === refreshToken && this.inFlight.accessToken === accessToken)
      return this.inFlight.result;
    const url = `${environment.authGateBaseUrl}/api/Auth/refresh`;

    const result: Observable<string> = this.http
      .post<RefreshTokenResponse>(url, {
        refreshToken,
        accessToken: accessToken ?? null,
      })
      .pipe(
        map((response) => {
          if (this.tokens.isOidc() || this.tokens.getRefreshToken() !== refreshToken || this.tokens.accessToken() !== accessToken)
            throw new Error("AUTH_SESSION_CHANGED");
          const nextAccessToken = response?.accessToken ?? "";
          const nextRefreshToken = response?.refreshToken ?? "";
          if (!nextAccessToken || !nextRefreshToken) {
            throw new Error("REFRESH_TOKEN_RESPONSE_INVALID");
          }
          if (response?.passwordChangeRequired === true) {
            throw new Error("PASSWORD_CHANGE_REQUIRED");
          }
          this.tokens.setTokens(nextAccessToken, nextRefreshToken, rememberMe);
          this.session.updateAuthenticatedToken(nextAccessToken);
          if (this.tokens.isOidc() || this.tokens.accessToken() !== nextAccessToken)
            throw new Error("REFRESH_TOKEN_RESPONSE_INVALID");
          return nextAccessToken;
        }),
        catchError((error) => {
          if (!isTemporarySessionFailure(error) && !this.tokens.isOidc() &&
              this.tokens.getRefreshToken() === refreshToken && this.tokens.accessToken() === accessToken) {
            this.tokens.clear();
            this.session.disconnect();
          }
          return throwError(() => error);
        }),
        finalize(() => {
          if (this.inFlight?.result === result) this.inFlight = null;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );

    this.inFlight = { refreshToken, accessToken, result };
    return result;
  }
}
