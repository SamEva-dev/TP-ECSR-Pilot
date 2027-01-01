import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { UserManager, WebStorageStateStore, type User } from 'oidc-client-ts';
import { AuthGateSession, AuthGateAccess, AuthGateLogout, AuthGateAccessState, AUTHGATE_CONFIG, safeAuthGateLandingUrl } from '@itech-core/authgate';
import { AuthTokenStore } from '../session/auth-token.store';
import { readResumeHint, matchesResumeSubject } from './shared-session-resume';
import { environment } from '../../environments/environment';

/** Session OIDC de l'application, distincte des autorisations métier legacy.
 * Le SDK vérifie state, nonce, issuer, ID token et JWKS durant le callback.
 * Aucun rôle n'est dérivé du jeton d'identité.
 */

const OIDC_ALLOWED_HUB_PATHS = ["/hubs/notifications"].map(path => path.toLowerCase());
const OIDC_REQUIRES_WORKSPACE = true;

export interface OidcWorkspace { id: string; label: string; active?: boolean; roles?: string[]; }
export interface OidcBusinessBootstrap {
  subject: string;
  state: string;
  workspaces: OidcWorkspace[];
  selectedWorkspaceId?: string | null;
  permissions?: string[];
  roles?: string[];
  permissionsResolved: boolean;
  businessSessionEstablished: boolean;
  version?: number;
  profile?: Record<string, unknown>;
}

@Injectable({ providedIn: 'root' })
export class OidcApplicationSessionService {
  private readonly tokens = inject(AuthTokenStore);
  private readonly shared = environment.authMode === 'oidc' && environment.useSharedAuthGate;
  private readonly sharedSession = this.shared ? inject(AuthGateSession) : null;
  private readonly sharedAccess = this.shared ? inject(AuthGateAccess) : null;
  private readonly sharedConfig = this.shared ? inject(AUTHGATE_CONFIG) : null;
  private readonly sharedLogout = this.shared ? inject(AuthGateLogout) : null;
  // The legacy SDK is never initialized in shared mode.
  private readonly manager = this.shared ? null! : new UserManager({
    authority: environment.oidc.authority,
    client_id: environment.oidc.clientId,
    redirect_uri: environment.oidc.redirectUri,
    response_type: 'code',
    scope: environment.oidc.scope,
    loadUserInfo: false,
    automaticSilentRenew: false, // AuthGate ne propose pas encore refresh_token/end_session.
    monitorSession: false,
    userStore: new WebStorageStateStore({ store: sessionStorage }),
    stateStore: new WebStorageStateStore({ store: sessionStorage }),
    post_logout_redirect_uri: `${location.origin}/auth/logout-callback`,
  });
  private readonly context = signal<OidcBusinessBootstrap | null>(null);
  readonly bootstrapResult = computed<OidcBusinessBootstrap | null>(() => this.shared
    ? this.sharedProjection(this.sharedAccess!.state()) : this.context());
  readonly ready = computed(() => this.bootstrapResult()?.businessSessionEstablished === true &&
    this.bootstrapResult()?.permissionsResolved === true && this.bootstrapResult()?.state === 'ready');
  private sharedReturnUrl = '/';

  private sharedProjection(state: AuthGateAccessState): OidcBusinessBootstrap | null {
    const identity = this.sharedSession!.state();
    if (identity.status !== 'authenticated' || !['ready','select_workspace','no_access','not_ready'].includes(state.status)) return null;
    const ready = state.status === 'ready';
    return { subject: identity.identity.subject, state: state.status === 'not_ready' ? state.reason! : state.status,
      workspaces: state.workspaces.map(w => ({...w, active: true})), selectedWorkspaceId: state.workspaceId,
      permissions: ready ? [...state.permissions] : [], roles: ready ? [...state.roles] : [],
      permissionsResolved: ready, businessSessionEstablished: ready, version: 1 };
  }

  private sharedCredential(): Pick<User, 'access_token' | 'profile' | 'expired'> | null {
    const token = this.sharedSession!.getAccessToken();
    const state = this.sharedSession!.state();
    return token && state.status === 'authenticated'
      ? {access_token: token, profile: {sub: state.identity.subject} as User['profile'], expired: false} : null;
  }

  private sharedResult(result: AuthGateAccessState): OidcBusinessBootstrap {
    // Reject superseded operations, even when they return a structurally valid result.
    if (result !== this.sharedAccess!.state() || !this.sharedSession!.getAccessToken()) throw new Error('OIDC_CONTEXT_UNAVAILABLE');
    const projection = this.sharedProjection(result);
    if (!projection) throw new Error('OIDC_CONTEXT_UNAVAILABLE');
    return projection;
  }

  private async sharedDiscover(): Promise<OidcBusinessBootstrap> {
    const result = this.sharedResult(await this.sharedAccess!.discover());
    if (result.state === 'select_workspace') {
      const available = result.workspaces;
      const selected = available.length === 1 ? available[0].id : this.recalledWorkspace(result.subject, result);
      if (selected) return this.selectWorkspace(selected);
    }
    if (result.state === 'no_access') this.forgetWorkspace();
    this.rememberReadySession(result);
    return result;
  }
  private pendingCallback?: Promise<{ response: OidcBusinessBootstrap; returnUrl: string }>;
  private pendingRestore?: Promise<OidcBusinessBootstrap | null>;
  private readonly ownApi = new URL(environment.apiBaseUrl);
  private readonly workspaceStoreKey = `itech.oidc.workspace.${environment.oidc.clientId}`;
  private readonly resumeKey = `${this.sharedConfig?.storageNamespace ?? ''}:pedagora-resume`;
  private readonly resumePendingKey = `${this.resumeKey}:pending`;
  private initialResumeAvailable = true;
  private resumeInFlight?: Promise<boolean>;

  private clearResume(): void {
    this.initialResumeAvailable = false;
    // A storage failure must never prevent an explicit logout or login.
    try { sessionStorage.removeItem(this.resumeKey); } catch { /* resume unavailable */ }
    try { sessionStorage.removeItem(this.resumePendingKey); } catch { /* resume unavailable */ }
  }

  private resumeEpoch(): string | null {
    return this.sharedConfig ? localStorage.getItem(`${this.sharedConfig.storageNamespace}:logout-epoch`) : null;
  }

  private rememberReadySession(result: OidcBusinessBootstrap): void {
    if (!this.shared) return;
    this.initialResumeAvailable = false;
    if (!this.tokens.isOidc() || result.state !== 'ready' || !result.businessSessionEstablished ||
        !result.permissionsResolved || !this.sharedAccess!.allows() || !this.sharedSession!.getAccessToken()) {
      this.clearResume();
      return;
    }
    try {
      const epoch = this.resumeEpoch();
      if (epoch && /^[a-f0-9]{64}$/.test(epoch)) {
        sessionStorage.setItem(this.resumeKey, JSON.stringify({ subject: result.subject, epoch }));
      } else sessionStorage.removeItem(this.resumeKey);
    } catch { /* current validated session remains usable; reload recovery is unavailable */ }
  }

  /** A fresh top-level code flow only after a previously authorized tab reloads.
   * Consumes the hint BEFORE redirect: failure/cancellation cannot loop.
   */
  resumeAfterReload(returnUrl: string): Promise<boolean> {
    if (this.resumeInFlight) return this.resumeInFlight;
    if (!this.shared || !this.tokens.isOidc() || !this.initialResumeAvailable) return Promise.resolve(false);
    this.initialResumeAvailable = false;
    const task = this.resumeSharedOnce(returnUrl);
    this.resumeInFlight = task;
    void task.then(() => { if (this.resumeInFlight === task) this.resumeInFlight = undefined; },
      () => { if (this.resumeInFlight === task) this.resumeInFlight = undefined; });
    return task;
  }

  private async resumeSharedOnce(returnUrl: string): Promise<boolean> {
    try {
      const hint = readResumeHint(sessionStorage.getItem(this.resumeKey), this.resumeEpoch());
      const interrupted = sessionStorage.getItem(this.resumePendingKey) !== null;
      this.clearResume();
      // Do not redirect if the one-shot marker could not be consumed.
      if (sessionStorage.getItem(this.resumeKey) !== null || sessionStorage.getItem(this.resumePendingKey) !== null) return false;
      if (!hint || interrupted || this.sharedSession!.getAccessToken() || this.sharedSession!.state().status !== 'anonymous') return false;
      sessionStorage.setItem(this.resumePendingKey, JSON.stringify(hint));
      this.sharedAccess!.clear();
      await this.sharedSession!.start(safeAuthGateLandingUrl(returnUrl, '/accueil'));
      return true;
    } catch {
      this.clearResume();
      return false;
    }
  }

  private readonly reauthAttemptKey = `itech.oidc.reauth.${environment.oidc.clientId}`;

  /** One channel per OIDC client, never shared across applications. No credentials in messages. */
  private readonly logoutChannel: BroadcastChannel | null =
    this.shared || typeof BroadcastChannel === 'undefined' ? null :
    new BroadcastChannel(`itech.oidc.logout.${environment.oidc.clientId}`);

  constructor() {
    if (this.shared) {
      // Legacy credentials remain isolated in their selected mode; OIDC never reads them.
      sessionStorage.removeItem(`oidc.user:${environment.oidc.authority}:${environment.oidc.clientId}`);
      // An observed expiration/revocation must not become an automatic re-login.
      // The first anonymous state on page load is intentionally not a logout.
      let hadIdentity = false;
      effect(() => {
        const authenticated = this.sharedSession!.state().status === 'authenticated';
        if (hadIdentity && !authenticated) this.clearResume();
        hadIdentity = authenticated;
      });
      return;
    }
    this.logoutChannel?.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (!event.data || typeof event.data !== 'object' ||
          (event.data as { action?: unknown }).action !== 'signout') return;
      this.invalidateBusinessContext();
      // A different tab signed out. Remove only this application's local OIDC user.
      // Do not call clearLocal(): it broadcasts again and could create a loop.
      void this.manager.removeUser().catch(() => this.invalidateBusinessContext());
    });
    this.manager.events.addAccessTokenExpired(() => this.invalidateBusinessContext());
    this.manager.events.addUserUnloaded(() => this.invalidateBusinessContext());
    if (this.ownApi.protocol !== 'https:' &&
        !(this.ownApi.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(this.ownApi.hostname))) {
      throw new Error('OIDC_API_HTTPS_REQUIRED');
    }
  }

  /** Leave OIDC locally; the central AuthGate SSO cookie is not closed. */
  async prepareLegacyLogin(): Promise<void> {
    if (this.shared) this.clearResume();
    if (this.shared) {
      if (this.sharedSession!.getAccessToken()) await this.clearLocal();
      else { this.sharedAccess!.clear(); this.sharedSession!.clearLocal(); this.forgetWorkspace(); }
    } else if (environment.authMode === 'oidc') {
      await this.clearLocal();
    }
    this.tokens.clear();
    this.tokens.selectLegacy();
  }

  async begin(returnUrl = '/', emailHint?: string): Promise<void> {
    this.tokens.selectOidc();
    this.forgetWorkspace(); // explicit login is a new choice; reload resume does not call begin().
    if (this.shared) {
      this.clearResume();
      this.sharedAccess!.clear();
      const hint = emailHint?.trim().toLowerCase();
      return this.sharedSession!.start(this.localReturn(returnUrl), hint && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hint) ? {loginHint: hint} : undefined);
    }
    // Ne jamais réutiliser les claims d'un JWT historique pour une connexion OIDC.
    this.context.set(null);
    await this.manager.signinRedirect({
      state: { returnUrl: this.localReturn(returnUrl) },
      ...(emailHint && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailHint.trim())
        ? { login_hint: emailHint.trim().toLowerCase() } : {}),
    });
  }

  async reauthenticateForEnrollment(returnUrl: string): Promise<void> {
    if (this.shared) {
      this.clearResume();
      this.sharedAccess!.clear();
      return this.sharedSession!.renew(this.localReturn(returnUrl), {maxAgeSeconds: 1});
    }
    this.invalidateBusinessContext();
    await this.manager.signinRedirect({ state: { returnUrl: this.localReturn(returnUrl) }, max_age: 1 });
  }

  /** Appel unique au callback. Idempotent contre le double rendu Angular. */
  complete(): Promise<{ response: OidcBusinessBootstrap; returnUrl: string }> {
    if (!this.tokens.isOidc()) return Promise.reject(new Error('OIDC_MODE_NOT_SELECTED'));
    if (this.shared) {
      if (this.pendingCallback) return this.pendingCallback;
      const task = this.completeShared();
      this.pendingCallback = task;
      void task.then(() => { if (this.pendingCallback === task) this.pendingCallback = undefined; },
        () => { if (this.pendingCallback === task) this.pendingCallback = undefined; });
      return task;
    }
    return this.pendingCallback ??= this.completeOnce();
  }

  private async completeShared(): Promise<{ response: OidcBusinessBootstrap; returnUrl: string }> {
    const pending = sessionStorage.getItem(this.resumePendingKey);
    try {
      const query = new URL(location.href).searchParams;
      if (this.sharedSession!.getAccessToken() && ['code','state','error'].some(k => query.has(k))) {
        history.replaceState(history.state, '', location.pathname);
        this.sharedAccess!.clear(); this.sharedSession!.clearLocal();
        throw new Error('AUTHGATE_OIDC_TRANSACTION_INVALID');
      }
      if (query.has('code') || query.has('state') || query.has('error')) {
        this.sharedReturnUrl = await this.sharedSession!.complete();
      }
      const user = this.sharedCredential();
      if (!user) throw new Error('OIDC_CALLBACK_SESSION_MISSING');
      if (pending !== null && !matchesResumeSubject(readResumeHint(pending, this.resumeEpoch()), user.profile.sub)) {
        this.sharedAccess!.clear(); this.sharedSession!.clearLocal(); this.forgetWorkspace();
        throw new Error('OIDC_SUBJECT_CHANGED');
      }
      sessionStorage.removeItem(this.resumePendingKey);
      return {response: await this.sharedDiscover(), returnUrl: this.sharedReturnUrl};
    } catch (error) {
      this.clearResume();
      throw error;
    }
  }

  private async completeOnce(): Promise<{ response: OidcBusinessBootstrap; returnUrl: string }> {
    try {
      // The authorization code can be redeemed exactly once. After a successful
      // exchange, clear code/state from the URL BEFORE calling the product API.
      // If bootstrap fails, retry only the API with the stored, verified OIDC user.
      const query = new URL(location.href).searchParams;
      const hasAuthorizationResponse = query.has('code') || query.has('state') || query.has('error');
      const user = hasAuthorizationResponse
        ? await this.manager.signinRedirectCallback()
        : await this.manager.getUser();
      if (!user || user.expired !== false || !user.access_token || !user.profile.sub) {
        throw new Error('OIDC_CALLBACK_SESSION_MISSING');
      }
      if (hasAuthorizationResponse) history.replaceState(history.state, '', '/auth/callback');
      sessionStorage.removeItem(this.reauthAttemptKey);
      const state = user.state as { returnUrl?: unknown } | undefined;
      const response = await this.bootstrap(user);
      return { response, returnUrl: this.localReturn(state?.returnUrl) };
    } catch (error) {
      this.context.set(null);
      // A failed callback or bootstrap must not keep a permanently rejected promise.
      // If the token exchange succeeded, restore() may retry API bootstrap safely.
      this.pendingCallback = undefined;
      throw error;
    }
  }

  /** A validated OIDC identity may retry business bootstrap without replaying the code. */
  async canResumeCallback(): Promise<boolean> {
    if (this.shared) return this.sharedSession!.getAccessToken() !== null;
    const user = await this.manager.getUser();
    return !!user && user.expired === false && !!user.access_token && !!user.profile.sub;
  }

  async restore(): Promise<OidcBusinessBootstrap | null> {
    if (this.shared) return this.sharedSession!.getAccessToken() ? this.sharedDiscover() : null;
    const user = await this.manager.getUser();
    if (!user || user.expired !== false) {
      this.invalidateBusinessContext();
      return null;
    }
    return this.bootstrap(user);
  }

  async selectWorkspace(workspaceId: string): Promise<OidcBusinessBootstrap> {
    if (this.shared) {
      this.forgetWorkspace();
      const result = this.sharedResult(await this.sharedAccess!.selectWorkspace(workspaceId));
      if (result.state === 'ready' && result.selectedWorkspaceId === workspaceId) this.rememberWorkspace(result.subject, workspaceId);
      this.rememberReadySession(result);
      return result;
    }
    const current = this.context();
    if (!current || !current.workspaces.some(w => w.id.toLowerCase() === workspaceId.toLowerCase() && w.active !== false)) {
      throw new Error('OIDC_WORKSPACE_NOT_AVAILABLE');
    }
    const user = await this.verifiedUser();
    // The server's context response does not repeat the discovery list.
    // Reuse ONLY the workspaces returned by the authenticated discovery endpoint;
    // the selected identifier is accepted only after a successful server POST.
    try {
      const response = await this.request('/api/v1/session/context', user, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId }),
      }, false);
      // Never replace a verified workspace by a different one sent by the server.
      if (response.selectedWorkspaceId && response.selectedWorkspaceId.toLowerCase() !== workspaceId.toLowerCase()) {
        throw new Error('OIDC_WORKSPACE_CONTEXT_MISMATCH');
      }
      const scoped: OidcBusinessBootstrap = {
        ...response,
        workspaces: current.workspaces,
        selectedWorkspaceId: workspaceId,
      };
      this.context.set(scoped);
      this.rememberWorkspace(scoped.subject, workspaceId);
      return scoped;
    } catch (error) {
      // A revoked membership or failed context switch must never retain old privileges.
      this.context.set(null);
      this.forgetWorkspace();
      throw error;
    }
  }

  async organizationRegistrationState(): Promise<{state: 'available' | 'pending' | 'recovery' | 'processing' | 'review' | 'blocked'; organizationName?: string; operationId?: string}> {
    const user = await this.verifiedUser();
    const response = await this.organizationRegistrationRequest(user);
    this.assertCurrentShared(user);
    this.invalidateSharedOnUnauthorized(user, response);
    if (response.status === 404 || response.status === 403) return { state: 'blocked' };
    if (!response.ok) throw new Error(`OIDC_REGISTRATION_HTTP_${response.status}`);
    const value = await response.json();
    this.assertCurrentShared(user);
    if (!['available', 'pending', 'recovery', 'processing', 'review', 'blocked'].includes(value?.state) ||
        (['pending', 'recovery'].includes(value.state) && typeof value.organizationName !== 'string')) throw new Error('OIDC_REGISTRATION_INVALID');
    return value;
  }

  async registerOrganization(organizationName: string): Promise<OidcBusinessBootstrap> {
    const name = organizationName.trim();
    if (!name || name.length > 200) throw new Error('ORGANIZATION_NAME_INVALID');
    const user = await this.verifiedUser();
    const response = await this.organizationRegistrationRequest(user, name);
    this.assertCurrentShared(user);
    this.invalidateSharedOnUnauthorized(user, response);
    if (!response.ok) {
      if (response.status === 409) {
        const body = await response.json().catch(() => null);
        if (['APPLICATION_ENROLLMENT_RECENT_AUTH_REQUIRED', 'APPLICATION_ENROLLMENT_MFA_PROOF_REQUIRED'].includes(body?.code))
          throw new Error(body.code);
      }
      throw new Error(`OIDC_REGISTRATION_HTTP_${response.status}`);
    }
    this.assertCurrentShared(user);
    if (this.shared) this.sharedAccess!.clear();
    this.context.set(null);
    this.forgetWorkspace();
    return this.bootstrap(user);
  }

  async additionalOrganizationState(): Promise<{ enabled: boolean; operationId?: string; status?: string; organizationId?: string }> {
    return this.additionalOrganizationRequest();
  }

  async createAdditionalOrganization(organizationName: string, requestId: string): Promise<{ operationId: string }> {
    return this.additionalOrganizationRequest({ organizationName, requestId });
  }

  private async additionalOrganizationRequest(body?: {organizationName: string; requestId: string}): Promise<any> {
    const user = await this.verifiedUser();
    const target = new URL('/api/v1/oidc/registration/organization/additional', this.ownApi.origin);
    const response = await fetch(target.href, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${user.access_token}`, 'Content-Type': 'application/json',
        ...(body ? { 'Idempotency-Key': body.requestId } : {}) },
      body: body ? JSON.stringify(body) : undefined, credentials: 'omit', cache: 'no-store', redirect: 'error'
    });
    this.assertCurrentShared(user);
    this.invalidateSharedOnUnauthorized(user, response);
    const value = await response.json().catch(() => null);
    this.assertCurrentShared(user);
    if (response.status === 429) {
      const seconds = Number(value?.retryAfterSeconds ?? response.headers.get('Retry-After'));
      throw Object.assign(new Error('ORGANIZATION_ENROLLMENT_RATE_LIMITED'), {
        retryAfterSeconds: Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400 ? seconds : 60
      });
    }
    if (!response.ok) throw new Error(value?.code ?? `OIDC_REGISTRATION_HTTP_${response.status}`);
    if (!value || (body ? typeof value.operationId !== 'string' : typeof value.enabled !== 'boolean'))
      throw new Error('OIDC_REGISTRATION_INVALID');
    return value;
  }

  private organizationRegistrationRequest(user: Pick<User, 'access_token'>, name?: string): Promise<Response> {
    const target = new URL('/api/v1/oidc/registration/organization', this.ownApi.origin);
    return fetch(target.href, {
      method: name === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${user.access_token}`, 'Content-Type': 'application/json',
        ...(name === undefined ? {} : { 'Idempotency-Key': crypto.randomUUID() }) },
      body: name === undefined ? undefined : JSON.stringify({ organizationName: name }),
      credentials: 'omit', cache: 'no-store', redirect: 'error',
    });
  }

  /** Accepts a server-verified invitation, never a client-provided user id or role. */
  async acceptInvitation(invitationToken: string): Promise<OidcBusinessBootstrap> {
    const token = invitationToken.trim();
    if (!token || token.length > 4096) throw new Error('PEDAGORA_INVITATION_TOKEN_INVALID');
    const user = await this.verifiedUser();
    const target = new URL('/api/v1/oidc/registration/invitation/accept', this.ownApi.origin);
    if (target.origin !== this.ownApi.origin) throw new Error('OIDC_CROSS_ORIGIN_BLOCKED');
    const response = await fetch(target.href, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${user.access_token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ invitationToken: token }),
      credentials: 'omit', cache: 'no-store', redirect: 'error',
    });
    this.assertCurrentShared(user);
    this.invalidateSharedOnUnauthorized(user, response);
    if (!response.ok) throw new Error(`PEDAGORA_INVITATION_HTTP_${response.status}`);
    this.assertCurrentShared(user);
    if (this.shared) this.sharedAccess!.clear();
    // Invitation acceptance is not authorization. Re-resolve actual server permissions.
    this.context.set(null);
    this.forgetWorkspace();
    return await this.bootstrap(user);
  }

  /** No legacy JWT, role, or front-end defaults are trusted in OIDC mode. */
  async ensureReady(): Promise<boolean> {
    if (this.shared) {
      if (!this.sharedSession!.getAccessToken()) return false;
      return this.sharedAccess!.allows();
    }
    if (this.ready()) {
      const user = await this.manager.getUser();
      if (user && user.expired === false && user.profile.sub?.toLowerCase() ===
          this.context()?.subject.toLowerCase()) return true;
      this.context.set(null);
    }
    if (!this.pendingRestore) {
      this.pendingRestore = this.restore()
        .catch(() => null)
        .finally(() => { this.pendingRestore = undefined; });
    }
    await this.pendingRestore;
    if (this.ready()) return true;
    // A previously authenticated user with an expired token can reauthorize
    // through the existing AuthGate browser SSO cookie. Do not redirect a new
    // user: the application's prelogin/registration flow must remain the entry.
    const staleUser = await this.manager.getUser();
    if (staleUser?.expired === true && staleUser.profile.sub) {
      await this.reauthorizeOnce();
    }
    return false;
  }

  /** At most one normal OIDC redirect per minute; never use an iframe or fake refresh token. */
  private async reauthorizeOnce(): Promise<void> {
    const now = Date.now();
    const last = Number(sessionStorage.getItem(this.reauthAttemptKey) ?? '0');
    if (Number.isFinite(last) && last > 0 && now - last < 60_000) return;
    sessionStorage.setItem(this.reauthAttemptKey, String(now));
    this.invalidateBusinessContext();
    try {
      await this.begin(this.localReturn(location.pathname + location.search));
    } catch {
      // Keep the rate limit on a failed redirect, avoiding a navigation loop.
      this.invalidateBusinessContext();
    }
  }

  hasPermission(permission: string): boolean {
    return this.ready() && (this.bootstrapResult()?.permissions ?? []).includes(permission);
  }

  hasRole(role: string): boolean {
    if (!this.ready()) return false;
    const result = this.bootstrapResult();
    // Roles must come from the *selected context response*, not a previous listing.
    const scopedRoles = result?.roles ?? [];
    return scopedRoles.some(value => value.toLowerCase() === role.toLowerCase());
  }

  /** Access token is only available to this application's own API after server authorization. */
  async accessTokenForApi(requestUrl: string): Promise<string | null> {
    if (this.shared) {
      if (!this.sharedAccess!.allows()) return null;
      try {
        const target = new URL(requestUrl);
        return target.origin === this.ownApi.origin && !target.username && !target.password && target.pathname.startsWith('/api/')
          ? this.sharedSession!.getAccessToken() : null;
      } catch { return null; }
    }
    if (!this.ready()) return null;
    const captured = this.context();
    let target: URL;
    if (!/^https?:\/\//i.test(requestUrl)) return null;
    try { target = new URL(requestUrl); }
    catch { return null; }
    if (target.origin !== this.ownApi.origin || target.username || target.password ||
        !target.pathname.startsWith('/api/')) return null;
    const user = await this.manager.getUser();
    if (captured !== this.context() || !this.ready() || !this.tokens.isOidc())
      throw new Error('OIDC_CONTEXT_UNAVAILABLE');
    if (!user || user.expired !== false || !user.access_token ||
        user.profile.sub?.toLowerCase() !== this.context()?.subject.toLowerCase()) {
      this.context.set(null);
      return null;
    }
    return user.access_token;
  }

  /**
   * URL strictly restricted to this product's realtime hubs. Workspace is a
   * selector, never an authorization grant; the hub validates membership.
   * Never put the access token in the URL: SignalR owns transport negotiation.
   */
  authorizedHubEndpoint(inputUrl: string): string | null {
    if (!this.ready()) return null;
    let target: URL;
    try { target = new URL(inputUrl); } catch { return null; }
    if (target.origin !== this.ownApi.origin ||
        !OIDC_ALLOWED_HUB_PATHS.includes(target.pathname.toLowerCase()) ||
        target.searchParams.has('access_token') || target.searchParams.has('workspaceId')) return null;
    if (OIDC_REQUIRES_WORKSPACE) {
      const workspaceId = this.bootstrapResult()?.selectedWorkspaceId;
      if (!workspaceId || !this.bootstrapResult()?.workspaces.some(w =>
          w.active !== false && w.id.toLowerCase() === workspaceId.toLowerCase())) return null;
      target.searchParams.set('workspaceId', workspaceId);
    }
    return target.href;
  }

  /** Only return a token after validating the exact hub URL and current subject. */
  /** Non-secret identity of the current shared session, used to reject old realtime events. */
  sessionGeneration(): unknown { return this.sharedSession?.state() ?? null; }

  /** UI diagnostic only; the SDK remains authoritative for access. */
  sessionExpired(): boolean {
    return this.tokens.isOidc() && this.sharedSession?.state().status === 'expired';
  }

  /** Advisory countdown only, never an authorization decision. No token is stored. */
  expiryWarning(): boolean {
    if (!this.tokens.isOidc() || !this.sharedSession || !this.ready()) return false;
    const token = this.sharedSession.getAccessToken();
    if (!token) return false;
    try {
      const parts = token.split('.');
      if (parts.length !== 3 || !parts[1] || parts[1].length > 32768) return false;
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as {exp?: unknown};
      if (typeof payload.exp !== 'number' || !Number.isSafeInteger(payload.exp)) return false;
      const remaining = payload.exp * 1000 - Date.now();
      return remaining > 0 && remaining <= 90000;
    } catch { return false; }
  }


  async accessTokenForHub(inputUrl: string, expectedEndpoint?: string): Promise<string> {
    const endpoint = this.authorizedHubEndpoint(inputUrl);
    if (!endpoint || (expectedEndpoint !== undefined && endpoint !== expectedEndpoint)) throw new Error('OIDC_HUB_CONTEXT_UNAVAILABLE');
    const user = await this.verifiedUser();
    if (this.authorizedHubEndpoint(inputUrl) !== endpoint) throw new Error('OIDC_HUB_CONTEXT_UNAVAILABLE');
    this.assertCurrentShared(user);
    if (user.profile.sub?.toLowerCase() !== this.bootstrapResult()?.subject.toLowerCase()) {
      this.context.set(null);
      throw new Error('OIDC_SUBJECT_CHANGED');
    }
    return user.access_token;
  }

  /** A denied product workspace is not a global sign-out. Do not retain its
   * grants or a silent-resume hint, but leave the central identity untouched. */
  invalidateProductWorkspace(): void {
    this.clearResume();
    this.forgetWorkspace();
    if (this.shared) this.sharedAccess!.clear();
    this.context.set(null);
  }

  /** Local sign-out leaves the central AuthGate cookie intact (other apps remain signed in). */
  async clearLocal(): Promise<void> {
    if (this.shared) {
      this.clearResume();
      this.sharedAccess!.clear(); this.forgetWorkspace(); this.sharedReturnUrl = '/';
      const result = await this.sharedLogout!.logout({otherTabs: true, revokeCurrent: true});
      if (result.otherTabs === 'unavailable' || result.pendingTransaction === 'unavailable') throw new Error('OIDC_LOCAL_LOGOUT_FAILED');
      if (result.remote === 'unconfirmed') throw new Error('OIDC_REMOTE_REVOCATION_UNCONFIRMED');
      return;
    }
    this.context.set(null);
    this.forgetWorkspace();
    try {
      await this.manager.removeUser();
    } finally {
      this.announceSignout();
    }
  }

  /** Browser redirect to AuthGate end-session; requires explicit confirmation at AuthGate. */
  async signOutGlobally(): Promise<void> {
    if (this.shared) {
      this.clearResume();
      this.sharedAccess!.clear(); this.forgetWorkspace(); this.sharedReturnUrl = '/';
      const result = await this.sharedLogout!.logout({otherTabs: true, revokeCurrent: true});
      if (result.otherTabs === 'unavailable' || result.pendingTransaction === 'unavailable') throw new Error('OIDC_GLOBAL_LOGOUT_FAILED');
      if (result.remote === 'unconfirmed') throw new Error('OIDC_REMOTE_REVOCATION_UNCONFIRMED');
      this.sharedLogout!.closeCentralSession(); return;
    }
    this.context.set(null);
    this.forgetWorkspace();
    // Clear this application's other tabs before leaving for AuthGate.
    this.announceSignout();
    try {
      await this.manager.signoutRedirect();
    } catch (error) {
      // A failed central logout must not leave a privileged local session active.
      await this.manager.removeUser();
      throw error;
    }
  }

  /** Process the OpenID Provider's state-checked post-logout redirect. */
  async completeGlobalSignOut(): Promise<void> {
    if (this.shared) {
      this.clearResume();
      // The central logout callback is not an authentication callback or proof of revocation.
      this.sharedAccess!.clear(); this.sharedSession!.clearLocal(); this.forgetWorkspace(); return;
    }
    try {
      await this.manager.signoutRedirectCallback();
    } finally {
      await this.clearLocal();
    }
  }

  private async bootstrap(user: Pick<User, 'access_token' | 'profile' | 'expired'>): Promise<OidcBusinessBootstrap> {
    if (this.shared) { this.assertCurrentShared(user); return this.sharedDiscover(); }
    try {
      const response = await this.request('/api/v1/session/bootstrap', user);
      this.context.set(response);
      // One and only one active workspace: proceed straight to the product.
      // The context POST still checks membership and all effective permissions.
      if (response.state === 'select_workspace') {
        const available = response.workspaces.filter(workspace => workspace.active !== false);
        if (available.length === 1) return await this.selectWorkspace(available[0].id);
      }
      const remembered = this.recalledWorkspace(response.subject, response);
      if (response.state === 'select_workspace' && remembered) {
        try {
          // Revalidate on the API after EACH reload. Never restore permissions from storage.
          return await this.selectWorkspace(remembered);
        } catch {
          this.context.set(response);
          this.forgetWorkspace();
        }
      }
      if (response.state === 'no_access' || response.workspaces.length === 0) this.forgetWorkspace();
      return response;
    } catch (error) {
      this.context.set(null);
      throw error;
    }
  }

  /** Stores only the verified workspace identifier, never roles, tokens or permissions. */
  private rememberWorkspace(subject: string, workspaceId: string): void {
    sessionStorage.setItem(this.workspaceStoreKey, JSON.stringify({ subject, workspaceId }));
  }

  private recalledWorkspace(subject: string, discovery: OidcBusinessBootstrap): string | null {
    try {
      const raw = sessionStorage.getItem(this.workspaceStoreKey);
      if (!raw) return null;
      const saved: unknown = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return null;
      const value = saved as { subject?: unknown; workspaceId?: unknown };
      if (typeof value.subject !== 'string' || value.subject.toLowerCase() !== subject.toLowerCase() ||
          typeof value.workspaceId !== 'string') {
        this.forgetWorkspace();
        return null;
      }
      const savedWorkspace = value.workspaceId;
      return discovery.workspaces.some(w => w.active !== false &&
        w.id.toLowerCase() === savedWorkspace.toLowerCase()) ? savedWorkspace : null;
    } catch {
      this.forgetWorkspace();
      return null;
    }
  }

  private forgetWorkspace(): void { sessionStorage.removeItem(this.workspaceStoreKey); }

  private announceSignout(): void {
    // Signal only: never broadcast tokens, subjects, email addresses or permissions.
    this.logoutChannel?.postMessage({ action: 'signout' });
  }

  /** Fail closed on token expiry, user unload, and server authorization denial. */
  private invalidateBusinessContext(): void {
    this.context.set(null);
    this.forgetWorkspace();
  }

  private invalidateSharedOnUnauthorized(user: Pick<User, 'access_token'>, response: Response): void {
    if (this.shared && response.status === 401) this.sharedSession!.invalidateIfCurrent(user.access_token);
  }

  private assertCurrentShared(user: Pick<User, 'access_token'>): void {
    if (this.shared && this.sharedSession!.getAccessToken() !== user.access_token) throw new Error('OIDC_SESSION_EXPIRED');
  }

  private async verifiedUser(): Promise<Pick<User, 'access_token' | 'profile' | 'expired'>> {
    if (this.shared) {
      const user = this.sharedCredential();
      if (!user) throw new Error('OIDC_SESSION_EXPIRED');
      return user;
    }
    const user = await this.manager.getUser();
    if (!user || user.expired !== false || !user.access_token || !user.profile.sub) {
      this.invalidateBusinessContext();
      throw new Error('OIDC_SESSION_EXPIRED');
    }
    return user;
  }

  private async request(
    path: string, user: Pick<User, 'access_token' | 'profile' | 'expired'>, init: RequestInit = {}, requireWorkspaceList = true,
  ): Promise<OidcBusinessBootstrap> {
    if (user.expired !== false || !user.access_token || !user.profile.sub) throw new Error('OIDC_SESSION_EXPIRED');
    if (!path.startsWith('/api/v1/session/') || path.includes('\\')) throw new Error('OIDC_API_PATH_INVALID');
    const target = new URL(path, this.ownApi.origin);
    if (target.origin !== this.ownApi.origin) throw new Error('OIDC_CROSS_ORIGIN_BLOCKED');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${user.access_token}`);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes((init.method ?? 'GET').toUpperCase()) && !headers.has('Idempotency-Key')) {
      headers.set('Idempotency-Key', crypto.randomUUID());
    }
    const http = await fetch(target.href, { ...init, headers, credentials: 'omit', cache: 'no-store', redirect: 'error' });
    if (!http.ok) {
      // A revoked or suspended identity must not retain a previously selected workspace.
      if (http.status === 401 || http.status === 403) this.invalidateBusinessContext();
      throw new Error(`OIDC_BUSINESS_HTTP_${http.status}`);
    }
    const data: unknown = await http.json();
    if (!data || typeof data !== 'object') throw new Error('OIDC_BOOTSTRAP_INVALID');
    const result = data as Partial<OidcBusinessBootstrap>;
    if (typeof result.subject !== 'string' || result.subject.toLowerCase() !== user.profile.sub.toLowerCase() ||
        typeof result.state !== 'string' || (requireWorkspaceList && !Array.isArray(result.workspaces)) ||
        typeof result.permissionsResolved !== 'boolean' ||
        typeof result.businessSessionEstablished !== 'boolean') {
      throw new Error('OIDC_BOOTSTRAP_CONTRACT_MISMATCH');
    }
    return result as OidcBusinessBootstrap;
  }

  private localReturn(value: unknown): string {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\') ||
        /^\/auth\/(?:callback|oidc-test)/i.test(value) || value.includes('\r') || value.includes('\n')) return '/';
    return value;
  }
}
