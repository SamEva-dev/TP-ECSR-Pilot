import { Injectable, signal } from "@angular/core";
import { environment } from "../../environments/environment";
import { restoreAuthenticationMode } from "./hybrid-mode";

const ACCESS_TOKEN_KEY = "pedagora-pilot.auth.access-token";
const REFRESH_TOKEN_KEY = "pedagora-pilot.auth.refresh-token";
const MODE_KEY = "pedagora-pilot.auth.mode";
const REMEMBER_KEY = "pedagora-pilot.auth.remember";
const WORKSPACE_PENDING_KEY = "pedagora-pilot.auth.workspace-selection-pending";

@Injectable({ providedIn: "root" })
export class AuthTokenStore {
  private readonly modeSignal = signal(restoreAuthenticationMode(environment.authMode,
    typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(MODE_KEY),
    typeof localStorage === "undefined" ? null : localStorage.getItem(MODE_KEY),
    typeof localStorage !== "undefined" && !!(localStorage.getItem(ACCESS_TOKEN_KEY) || localStorage.getItem(REFRESH_TOKEN_KEY))));
  readonly mode = this.modeSignal.asReadonly();
  isOidc(): boolean { return this.mode() === "oidc"; }
  selectLegacy(): void { this.selectMode("legacy"); }
  selectOidc(): void { if (!this.isOidc()) this.clear(); this.selectMode("oidc"); }
  private selectMode(mode: "legacy" | "oidc"): void {
    sessionStorage.setItem(MODE_KEY, mode);
    this.modeSignal.set(mode);
  }
  private readonly accessTokenSignal = signal<string | null>(
    this.restoreAccessToken(),
  );
  readonly accessToken = this.accessTokenSignal.asReadonly();

  setTokens(
    accessToken: string,
    refreshToken?: string | null,
    rememberMe = false,
  ): void {
    if (this.isOidc()) throw new Error("LEGACY_MODE_REQUIRED");
    this.clearStorageOnly();
    this.selectLegacy();
    if (rememberMe) localStorage.setItem(MODE_KEY, "legacy");
    else localStorage.removeItem(MODE_KEY);

    const storage = rememberMe ? localStorage : sessionStorage;
    storage.setItem(ACCESS_TOKEN_KEY, accessToken);
    if (refreshToken) storage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    localStorage.setItem(REMEMBER_KEY, rememberMe ? "1" : "0");

    this.accessTokenSignal.set(accessToken);
  }

  // Tab-local navigation state, not an authorization grant. It survives F5
  // and token refresh while the user is choosing an organization.
  requireWorkspaceSelection(): void {
    if (!this.isOidc()) sessionStorage.setItem(WORKSPACE_PENDING_KEY, "1");
  }

  isWorkspaceSelectionPending(): boolean {
    return !this.isOidc() && !!this.accessToken() && sessionStorage.getItem(WORKSPACE_PENDING_KEY) === "1";
  }

  completeWorkspaceSelection(): void {
    sessionStorage.removeItem(WORKSPACE_PENDING_KEY);
  }

  getRefreshToken(): string | null {
    if (this.isOidc()) return null;
    const token = this.accessToken();
    if (!token) return null;
    if (sessionStorage.getItem(ACCESS_TOKEN_KEY) === token) return sessionStorage.getItem(REFRESH_TOKEN_KEY);
    if (localStorage.getItem(ACCESS_TOKEN_KEY) === token) return localStorage.getItem(REFRESH_TOKEN_KEY);
    return null;
  }

  rememberMe(): boolean {
    const token = this.accessToken();
    return !!token && localStorage.getItem(ACCESS_TOKEN_KEY) === token && localStorage.getItem(REMEMBER_KEY) === "1";
  }

  clear(): void {
    this.completeWorkspaceSelection();
    // Never delete a different tab's newly established persistent credentials.
    const token = this.accessToken();
    if (token && localStorage.getItem(ACCESS_TOKEN_KEY) === token) {
      localStorage.removeItem(ACCESS_TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      localStorage.removeItem(REMEMBER_KEY);
      localStorage.removeItem(MODE_KEY);
    }
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_TOKEN_KEY);
    this.accessTokenSignal.set(null);
  }

  private restoreAccessToken(): string | null {
    if (typeof window === "undefined" || this.isOidc()) return null;
    return (
      sessionStorage.getItem(ACCESS_TOKEN_KEY) ??
      (environment.authMode === "legacy" || localStorage.getItem(MODE_KEY) === "legacy" ? localStorage.getItem(ACCESS_TOKEN_KEY) : null)
    );
  }

  private clearStorageOnly(): void {
    if (typeof window === "undefined") return;
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  }
}
