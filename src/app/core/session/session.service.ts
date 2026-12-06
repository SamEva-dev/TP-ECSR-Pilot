import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import type { DemoSession, UserRole } from "../models/app.models";
import { AuthTokenStore } from "./auth-token.store";
import { HttpClient } from "@angular/common/http";
import { environment } from "../../environments/environment";
import { emptyDisplayProfile, readBoundDisplayProfile, type DisplayProfile } from "./oidc-display-profile";
import { OidcApplicationSessionService, type OidcBusinessBootstrap } from "../oidc/oidc-application-session.service";

const STORAGE_KEY = "tp-ecsr-pilot.session";
const LEGACY_KEY = "tp-ecsr-pilot.demo-session";

type JwtPayload = Record<string, unknown> & {
  sub?: string;
  email?: string;
  given_name?: string;
  family_name?: string;
  org_id?: string;
  organization_id?: string;
  roles?: string | string[];
  role?: string | string[];
  permissions?: string | string[];
  permission?: string | string[];
  exp?: number;
};

@Injectable({ providedIn: "root" })
export class SessionService {
  private readonly tokens = inject(AuthTokenStore);
  private readonly oidc = inject(OidcApplicationSessionService);
  private readonly http = inject(HttpClient);
  private readonly oidcProfile = signal<{ context: OidcBusinessBootstrap; profile: DisplayProfile } | null>(null);

  constructor() {
    // One request per established context. Cancellation and reference binding
    // prevent an old response from crossing a logout or workspace switch.
    effect(onCleanup => {
      const context = this.tokens.isOidc() && this.oidc.ready() ? this.oidc.bootstrapResult() : null;
      this.oidcProfile.set(null);
      if (!context?.subject || !context.selectedWorkspaceId) return;
      const subject = context.subject;
      const organizationId = context.selectedWorkspaceId;
      const subscription = untracked(() => this.http.get<unknown>(
        `${environment.apiBaseUrl}/api/v1/me/profile`,
      ).subscribe({
        next: value => {
          if (!this.tokens.isOidc() || !this.oidc.ready() || this.oidc.bootstrapResult() !== context) return;
          const profile = readBoundDisplayProfile(value, subject, organizationId);
          if (profile) this.oidcProfile.set({ context, profile });
        },
        // Profile availability is not an authentication or authorization decision.
        error: () => { /* Keep the neutral display; retry on the next context or reload. */ },
      }));
      onCleanup(() => subscription.unsubscribe());
    });
  }

  private readonly sessionSignal = signal<DemoSession | null>(this.restore());
  private readonly promotionSignal = signal(
    this.sessionSignal()?.promotionId ?? "",
  );

  // UI-only projection from the API-validated OIDC context. It is never used
  // as proof of authorization: every API endpoint validates the bearer token,
  // membership and effective permissions on each request.
  readonly session = computed<DemoSession | null>(() => {
    if (!this.tokens.isOidc()) return this.sessionSignal();
    const context = this.oidc.bootstrapResult();
    if (!this.oidc.ready() || !context?.subject || !context.selectedWorkspaceId) return null;
    const roles = context.roles ?? [];
    const bound = this.oidcProfile();
    const profile = bound?.context === context ? bound.profile : emptyDisplayProfile;
    return {
      authMode: 'authgate', userId: context.subject,
      organizationId: context.selectedWorkspaceId,
      ...profile, promotionId: '',
      role: this.mapRole(roles), roles,
      permissions: context.permissions ?? [],
    };
  });
  readonly promotionId = this.promotionSignal.asReadonly();
  readonly isConnected = computed(() => this.session() !== null);
  readonly role = computed<UserRole>(() => this.session()?.role ?? 'stagiaire');

  hasValidToken(): boolean {
    if (this.tokens.isOidc()) return this.oidc.ready();
    const token = this.tokens.accessToken();
    const payload = token ? this.decodeJwt(token) : {};
    const session = this.sessionSignal();
    return (
      !!session &&
      !!payload.exp &&
      payload.exp * 1000 > Date.now() &&
      session.userId === payload.sub &&
      session.organizationId === (payload.org_id ?? payload.organization_id)
    );
  }

  /** UI grants are projected from the API, never a new authentication credential. */
  applyVerifiedLegacyContext(value: { userId: string; organizationId: string; roles: string[]; permissions: string[] }): boolean {
    const current = this.sessionSignal();
    if (this.tokens.isOidc() || !this.hasValidToken() || !current ||
        value?.userId?.toLowerCase() !== current.userId?.toLowerCase() ||
        value?.organizationId?.toLowerCase() !== current.organizationId?.toLowerCase() ||
        !Array.isArray(value.roles) || !value.roles.every(x => typeof x === "string") ||
        !Array.isArray(value.permissions) || !value.permissions.every(x => typeof x === "string")) return false;
    this.connect({ ...current, roles: value.roles, role: this.mapRole(value.roles), permissions: value.permissions });
    return true;
  }

  connectAuthenticatedToken(accessToken: string): void {
    this.applyAuthenticatedToken(accessToken, "");
  }

  updateAuthenticatedToken(accessToken: string): void {
    this.applyAuthenticatedToken(accessToken, this.promotionSignal());
  }

  private applyAuthenticatedToken(
    accessToken: string,
    promotionId: string,
  ): void {
    const payload = this.decodeJwt(accessToken);
    if (
      !payload.exp ||
      payload.exp * 1000 <= Date.now() ||
      typeof payload.sub !== "string" ||
      typeof (payload.org_id ?? payload.organization_id) !== "string"
    ) {
      this.disconnect();
      this.tokens.clear();
      return;
    }
    this.connect(this.sessionFromPayload(payload, promotionId));
  }

  private sessionFromPayload(
    payload: JwtPayload,
    promotionId: string,
  ): DemoSession {
    const roles = this.readClaimValues(payload.roles, payload.role);
    const permissions = this.readClaimValues(
      payload.permissions,
      payload.permission,
    );

    const session: DemoSession = {
      authMode: "authgate",
      userId: typeof payload.sub === "string" ? payload.sub : undefined,
      organizationId:
        typeof payload.org_id === "string"
          ? payload.org_id
          : typeof payload.organization_id === "string"
            ? payload.organization_id
            : undefined,
      email: typeof payload.email === "string" ? payload.email : "",
      firstName:
        typeof payload.given_name === "string" ? payload.given_name : "",
      lastName:
        typeof payload.family_name === "string" ? payload.family_name : "",
      role: this.mapRole(roles),
      roles,
      permissions,
      // The real cohort is selected from /api/v1/me/workspace after login.
      promotionId,
    };

    return session;
  }

  setPromotion(id: string): void {
    this.promotionSignal.set(id);
    const s = this.sessionSignal();
    if (s) {
      const n = { ...s, promotionId: id };
      this.sessionSignal.set(n);
      this.persistSession(n);
    }
  }

  disconnect(): void {
    this.oidcProfile.set(null);
    this.sessionSignal.set(null);
    this.promotionSignal.set("");
    this.clearStoredSession();
  }

  initials(): string {
    const s = this.session();
    if (!s) return "";

    const first = s.firstName?.[0] ?? "";
    const last = s.lastName?.[0] ?? "";
    return `${first}${last}`.toUpperCase() || s.email.slice(0, 2).toUpperCase();
  }

  private connect(s: DemoSession): void {
    this.sessionSignal.set(s);
    this.promotionSignal.set(s.promotionId);
    this.persistSession(s);
  }

  private restore(): DemoSession | null {
    if (this.tokens.isOidc() || typeof localStorage === "undefined" || typeof sessionStorage === "undefined")
      return null;

    const token = this.tokens.accessToken();
    const payload = token ? this.decodeJwt(token) : {};
    if (!payload.exp || payload.exp * 1000 <= Date.now()) {
      // The refresh token must remain available for authGuard to renew the session.
      this.clearStoredSession();
      return null;
    }

    const preferred = this.tokens.rememberMe() ? localStorage : sessionStorage;
    // Read the legacy location once so an already open session survives deployment.
    const raw = preferred.getItem(STORAGE_KEY) ??
      (preferred === localStorage ? sessionStorage : localStorage).getItem(STORAGE_KEY);
    if (!raw) return null;

    try {
      const session = JSON.parse(raw) as DemoSession;
      if (
        session.authMode === "authgate" &&
        session.userId === payload.sub &&
        session.organizationId === (payload.org_id ?? payload.organization_id)
      ) {
        const restored = this.sessionFromPayload(payload, session.promotionId ?? "");
        this.persistSession(restored);
        return restored;
      }
    } catch {
      // Invalid or obsolete session data must not survive restoration.
    }

    this.clearStoredSession();
    return null;
  }

  private persistSession(session: DemoSession): void {
    if (typeof localStorage === "undefined" || typeof sessionStorage === "undefined")
      return;
    const persistent = this.tokens.rememberMe();
    this.clearStoredSession();
    (persistent ? localStorage : sessionStorage).setItem(
      STORAGE_KEY,
      JSON.stringify(session),
    );
  }

  private clearStoredSession(): void {
    if (typeof localStorage === "undefined" || typeof sessionStorage === "undefined")
      return;
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_KEY);
    sessionStorage.removeItem(LEGACY_KEY);
  }

  private decodeJwt(token: string): JwtPayload {
    try {
      const part = token.split(".")[1];
      if (!part) return {};
      const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
      const padded = normalized.padEnd(
        normalized.length + ((4 - (normalized.length % 4)) % 4),
        "=",
      );
      const json = decodeURIComponent(
        atob(padded)
          .split("")
          .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
          .join(""),
      );
      return JSON.parse(json) as JwtPayload;
    } catch {
      return {};
    }
  }

  private readClaimValues(...values: unknown[]): string[] {
    const result = new Set<string>();

    for (const value of values) {
      if (Array.isArray(value)) {
        value.forEach((item) => {
          if (typeof item === "string" && item.trim()) result.add(item.trim());
        });
        continue;
      }

      if (typeof value !== "string" || !value.trim()) continue;

      const raw = value.trim();
      if (raw.startsWith("[")) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            parsed.forEach((item) => {
              if (typeof item === "string" && item.trim())
                result.add(item.trim());
            });
            continue;
          }
        } catch {
          // Fall through to scalar parsing.
        }
      }

      raw
        .split(/[ ,]+/)
        .filter(Boolean)
        .forEach((item) => result.add(item));
    }

    return [...result];
  }

  private mapRole(roles: string[]): UserRole {
    const normalized = roles.map((role) => role.toLowerCase());

    if (normalized.some((role) => role.includes("jury"))) return "jury";
    if (normalized.some((role) => role.includes("student"))) return "stagiaire";
    if (normalized.some((role) => role.includes("secretariat")))
      return "secretariat";
    if (
      normalized.some(
        (role) =>
          role.includes("trainer") || role.includes("pedagogicalmanager"),
      )
    ) {
      return "formateur";
    }

    if (
      normalized.some(
        (role) =>
          role.includes("organizationadministrator") ||
          role.includes("organizationdirection") ||
          role.includes("sitedirection") ||
          role.includes("platformadministrator"),
      )
    )
      return "direction";
    return "stagiaire";
  }
}
