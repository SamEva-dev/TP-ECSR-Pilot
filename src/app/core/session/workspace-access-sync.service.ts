import { HttpClient } from "@angular/common/http";
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import { Router } from "@angular/router";
import { Subject, firstValueFrom, takeUntil, timeout } from "rxjs";
import { environment } from "../../environments/environment";
import { OidcApplicationSessionService } from "../oidc/oidc-application-session.service";
import { RealtimeService } from "../realtime/realtime.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";
import { AuthTokenStore } from "./auth-token.store";
import { SessionService } from "./session.service";
import { accessFingerprint, accessIdentityKey, clearAccessReload, matchesUiGrants, readEffectiveAccess,
  reserveAccessReload, type AccessIdentity } from "./effective-access-snapshot";

type SyncState = "checking" | "ready" | "unavailable" | "changed" | "denied";
interface Binding extends AccessIdentity {
  oidc: boolean;
  credential: unknown;
  context: unknown;
}
function sameBinding(a: Binding | null, b: Binding | null): boolean {
  if (!a || !b) return a === b;
  return a.oidc === b.oidc && a.credential === b.credential && a.context === b.context &&
    accessIdentityKey(a) === accessIdentityKey(b);
}

/** Component-scoped coordinator: the authenticated shell starts it for EVERY
 * route (including routes without a realtime store). SignalR is an invalidation
 * hint; only GET /me with the selected, authenticated context is authoritative. */
@Injectable()
export class WorkspaceAccessSyncService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly tokens = inject(AuthTokenStore);
  private readonly session = inject(SessionService);
  private readonly oidc = inject(OidcApplicationSessionService);
  private readonly realtime = inject(RealtimeService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<SyncState>("checking");
  readonly blocked = computed(() => this.state() !== "ready");
  private readonly retryRevision = signal(0);
  private stopped = false;
  private running = false;
  private sequence = 0;
  private baseline: string | null = null;
  private identityKey = "";
  private lastBinding: Binding | null = null;
  private lastLoss = this.realtime.connectionLossRevision();
  private lastValidation = this.realtime.accessValidationRevision();
  private refreshWorkspace = false;
  private lostWithoutBaseline = false;
  private readonly binding = computed<Binding | null>(() => {
    const current = this.session.session();
    if (!current?.userId || !current.organizationId) return null;
    const oidc = this.tokens.isOidc();
    const credential = oidc ? this.oidc.sessionGeneration() : this.tokens.accessToken();
    const context = oidc ? this.oidc.bootstrapResult() : null;
    if (oidc ? !context || !this.oidc.ready() : !credential) return null;
    return {userId: current.userId, organizationId: current.organizationId, oidc, credential, context};
  }, {equal: sameBinding});

  constructor() {
    void this.realtime.start().catch(() => undefined);
    effect(onCleanup => {
      const binding = this.binding();
      const validation = this.realtime.accessValidationRevision();
      const loss = this.realtime.connectionLossRevision();
      this.retryRevision();
      if (this.stopped) return;
      const run = ++this.sequence;
      const cancel = new Subject<void>();
      onCleanup(() => { ++this.sequence; cancel.next(); cancel.complete(); });
      untracked(() => {
        if (!binding) {
          this.running = false;
          this.state.set("denied");
          this.workspace.discardAccessSnapshot();
          const reason = this.tokens.isOidc() && this.oidc.sessionExpired() ? "sessionExpired=1" : "workspaceAccessDenied=1";
          void this.router.navigateByUrl(`/connexion?${reason}`, {replaceUrl: true});
          return;
        }
        const key = `${binding.oidc ? "oidc" : "legacy"}:${accessIdentityKey(binding)}`;
        if (key !== this.identityKey) {
          if (this.identityKey) this.lastLoss = loss;
          this.identityKey = key;
          this.baseline = null;
          this.refreshWorkspace = false;
          this.lostWithoutBaseline = false;
        }
        if (loss !== this.lastLoss) {
          this.refreshWorkspace = true;
          if (this.baseline === null) this.lostWithoutBaseline = true;
        }
        this.lastLoss = loss;
        const validationRequested = validation !== this.lastValidation;
        this.lastValidation = validation;
        const bindingChanged = !sameBinding(binding, this.lastBinding);
        this.lastBinding = binding;
        // Regular background checks leave a valid view usable. A loss, new
        // credential or previous failure gates it until the authority responds.
        if (bindingChanged || validationRequested || this.refreshWorkspace || this.state() !== "ready") this.state.set("checking");
        this.running = true;
        void this.verify(binding, run, cancel).finally(() => {
          if (this.sequence === run) this.running = false;
        });
      });
    });
    // A connected hub is not proof of unchanged authorization. Poll /me even
    // while connected: an administrator may revoke a grant without a hub event.
    const timer = setInterval(() => {
      if (this.state() !== "changed") this.retry();
    }, 30_000);
    const visible = () => { if (document.visibilityState === "visible" && this.state() !== "changed") this.retry(); };
    document.addEventListener("visibilitychange", visible);
    this.destroyRef.onDestroy(() => {
      this.pause();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      void this.realtime.stop().catch(() => undefined);
    });
  }

  retry(): void {
    if (this.stopped || this.running || this.state() === "denied") return;
    this.retryRevision.update(value => value + 1);
  }

  /** Explicit logout must not become an involuntary access-denied message. */
  pause(): void { this.stopped = true; ++this.sequence; }

  private isCurrent(binding: Binding, run: number): boolean {
    return !this.stopped && this.sequence === run && sameBinding(binding, this.binding());
  }

  private async verify(binding: Binding, run: number, cancel: Subject<void>): Promise<void> {
    try {
      const response = await firstValueFrom(this.http.get<unknown>(`${environment.apiBaseUrl}/api/v1/me`)
        .pipe(timeout({first: 10_000}), takeUntil(cancel)));
      if (!this.isCurrent(binding, run)) return;
      const snapshot = readEffectiveAccess(response, binding);
      const current = this.session.session();
      if (!snapshot || !current) { this.unavailable(); return; }
      const fingerprint = accessFingerprint(snapshot);
      const uiMatches = matchesUiGrants(snapshot, current.roles ?? [], current.permissions ?? [], binding.oidc);
      const changed = this.baseline === null ? !uiMatches || this.lostWithoutBaseline : this.baseline !== fingerprint;
      // A routine Legacy token refresh can temporarily replace UI grants with
      // JWT claims. Reapply the verified product projection without a reload
      // when the authoritative grants/scopes themselves have not changed.
      if (!binding.oidc && !uiMatches && !this.session.applyVerifiedLegacyContext(snapshot)) {
        if (this.isCurrent(binding, run)) this.unavailable();
        return;
      }
      if (!this.isCurrent(binding, run)) return;
      if (changed || (binding.oidc && !uiMatches)) {
        // A confirmed change must recreate guards, components and singleton
        // caches. Reload the product document, not the central AuthGate session.
        this.state.set("changed");
        this.workspace.discardAccessSnapshot();
        this.refreshWorkspace = true;
        try {
          if (reserveAccessReload(sessionStorage, Date.now())) location.reload();
        } catch { /* stay blocked; retry or sign in again */ }
        return;
      }
      this.baseline = fingerprint;
      this.lostWithoutBaseline = false;
      if (this.refreshWorkspace) {
        const refreshed = await this.workspace.refreshAfterAccessCheck();
        if (!this.isCurrent(binding, run)) return;
        if (!refreshed) { this.unavailable(); return; }
        this.refreshWorkspace = false;
      }
      try { clearAccessReload(sessionStorage); } catch { /* storage may be unavailable */ }
      this.state.set("ready");
    } catch (error) {
      if (!this.isCurrent(binding, run)) return;
      const status = (error as {status?: number} | null)?.status;
      if (status === 401 || status === 403) {
        // Do not revoke the central session, other organizations, or other apps.
        this.state.set("denied");
        this.workspace.discardAccessSnapshot();
        if (binding.oidc) this.oidc.invalidateProductWorkspace();
        else this.tokens.clear();
        this.session.disconnect();
        this.pause();
        void this.router.navigateByUrl("/connexion?workspaceAccessDenied=1", {replaceUrl: true});
      } else this.unavailable();
    }
  }

  private unavailable(): void {
    // An authority outage is not proof of revocation; keep the credentials for
    // retry, but do not expose the unverified workspace snapshot.
    this.state.set("unavailable");
    this.refreshWorkspace = true;
    this.workspace.discardAccessSnapshot();
  }
}
