import { Injectable, effect, inject, signal } from "@angular/core";
import {
  HubConnection,
  HubConnectionBuilder,
  HttpTransportType,
  LogLevel,
} from "@microsoft/signalr";
import { environment } from "../../environments/environment";
import { AuthTokenStore } from "../session/auth-token.store";
import { OidcApplicationSessionService } from "../oidc/oidc-application-session.service";

export interface PedagoraRealtimeEvent {
  eventId: string;
  typeKey: string;
  occurredOnUtc: string;
  payload: unknown;
}

@Injectable({ providedIn: "root" })
export class RealtimeService {
  private readonly tokens = inject(AuthTokenStore);
  private readonly oidc = inject(OidcApplicationSessionService);
  private connection?: HubConnection;
  private connectionToken: string | null = null;
  private connectionGeneration: unknown = null;
  private queued: Promise<void> = Promise.resolve();
  private token: string | null = this.identityKey();
  private generation: unknown = this.oidcGeneration();
  private wanted = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryAttempt = 0;
  private authorizationDenied = false;
  private readonly maxRetries = 5;
  // Monotonic, credential-free notifications for the shell. A boolean alone can
  // miss a close/reconnect occurring within the same Angular effect turn.
  readonly accessValidationRevision = signal(0);
  readonly connectionLossRevision = signal(0);
  readonly connected = signal(false);
  readonly lastEvent = signal<PedagoraRealtimeEvent | null>(null);

  constructor() {
    effect(() => {
      const token = this.identityKey();
      const generation = this.oidcGeneration();
      if (token === this.token && generation === this.generation) return;
      this.token = token; this.generation = generation;
      this.authorizationDenied = false;
      this.clearRetry();
      // Drop data belonging to the previous identity immediately, before async teardown.
      this.lastEvent.set(null);
      this.connected.set(false);
      if (this.wanted)
        void this.enqueue(() => this.openFor(token)).catch(() => undefined);
    });
  }

  private oidcGeneration(): unknown {
    return this.tokens.isOidc() && environment.useSharedAuthGate ? this.oidc.sessionGeneration() : null;
  }

  private identityKey(): string | null {
    if (!this.tokens.isOidc()) return this.tokens.accessToken();
    const context = this.oidc.bootstrapResult();
    return this.oidc.ready() && context?.selectedWorkspaceId
      ? `${context.subject}:${context.selectedWorkspaceId}` : null;
  }

  start(): Promise<void> {
    this.wanted = true;
    return this.enqueue(() => this.openFor(this.identityKey()));
  }

  stop(): Promise<void> {
    this.wanted = false;
    this.connected.set(false);
    this.clearRetry();
    this.lastEvent.set(null);
    return this.enqueue(async () => {
      await this.closeConnection();
    });
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const next = this.queued.then(action, action);
    this.queued = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async closeConnection(): Promise<void> {
    const previous = this.connection;
    this.connection = undefined;
    this.connectionToken = null;
    this.connectionGeneration = null;
    this.connected.set(false);
    if (previous) await previous.stop();
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.retryAttempt = 0;
  }

  private legacyTokenExpired(): boolean {
    if (this.tokens.isOidc()) return false;
    const token = this.tokens.accessToken();
    if (!token) return true;
    try {
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
      return typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now() + 5000;
    } catch { return true; }
  }

  private isAuthorizationFailure(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const e = error as { statusCode?: number; message?: string; innerErrors?: unknown[] };
    return e.statusCode === 401 || e.statusCode === 403 ||
      /(?:status code|statuscode)\s*[:=]?\s*(?:401|403)\b|\bOIDC_(?:HUB_CONTEXT_UNAVAILABLE|SESSION_EXPIRED|SUBJECT_CHANGED)\b|\bREALTIME_SESSION_EXPIRED\b/i.test(e.message ?? '') ||
      (Array.isArray(e.innerErrors) && e.innerErrors.some(item => this.isAuthorizationFailure(item)));
  }

  private requestAccessValidation(lostConnection = false): void {
    if (lostConnection) this.connectionLossRevision.set(this.connectionLossRevision() + 1);
    this.accessValidationRevision.set(this.accessValidationRevision() + 1);
  }

  private scheduleRetry(token: string, generation: unknown, error?: unknown, validationRequested = false): void {
    if (!this.wanted || this.identityKey() !== token || this.oidcGeneration() !== generation) return;
    if (this.isAuthorizationFailure(error)) {
      if (!this.authorizationDenied && !validationRequested) this.requestAccessValidation();
      this.authorizationDenied = true;
      this.clearRetry();
      return;
    }
    if (this.authorizationDenied || this.legacyTokenExpired() || this.retryTimer || this.retryAttempt >= this.maxRetries)
      return;
    const delay = Math.min(30000, 2000 * 2 ** this.retryAttempt++);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.wanted && this.identityKey() === token && this.oidcGeneration() === generation)
        void this.enqueue(() => this.openFor(token, true)).catch(() => undefined);
    }, delay);
  }

  private async openFor(token: string | null, scheduled = false): Promise<void> {
    if (!this.wanted || this.identityKey() !== token || this.authorizationDenied) return;
    if (this.connection && this.connected() && this.connectionToken === token && this.connectionGeneration === this.oidcGeneration()) return;
    if (this.retryTimer || (!scheduled && this.retryAttempt >= this.maxRetries)) return;
    await this.closeConnection();
    if (!token || this.legacyTokenExpired() || !this.wanted || this.identityKey() !== token) return;
    const hubBase = `${environment.apiBaseUrl}/hubs/notifications`;
    const hubUrl = this.tokens.isOidc()
      ? this.oidc.authorizedHubEndpoint(hubBase) : hubBase;
    if (!hubUrl) return;
    const generation = this.oidcGeneration();
    const valid = () => this.wanted && this.identityKey() === token && this.oidcGeneration() === generation;
    const connection = new HubConnectionBuilder()
      .withUrl(hubUrl, {
        accessTokenFactory: async () => {
          if (!valid()) throw new Error('OIDC_HUB_CONTEXT_UNAVAILABLE');
          const credential = this.tokens.isOidc()
            ? await this.oidc.accessTokenForHub(hubBase, hubUrl)
            : (this.legacyTokenExpired() ? null : this.tokens.accessToken());
          if (!valid() || !credential) throw new Error('REALTIME_SESSION_EXPIRED');
          return credential;
        },
        transport: HttpTransportType.WebSockets | HttpTransportType.LongPolling,
      })
      // One reconnect scheduler: do not stack SDK retries with application retries.
      .configureLogging(
        // SignalR may include the access_token query in connection diagnostics.
        // Suppress SDK logs; transport URLs can still appear in browser Network tools.
        LogLevel.None,
      )
      .build();
    this.connection = connection;
    this.connectionToken = token;
    this.connectionGeneration = generation;
    let closed = false;
    let established = false;
    connection.on("domainEvent", (event: PedagoraRealtimeEvent) => {
      if (!closed && this.connection === connection && valid())
        this.lastEvent.set(event);
    });
    connection.onclose((error) => {
      closed = true;
      if (this.connection === connection) {
        this.connected.set(false);
        this.lastEvent.set(null);
        if (valid()) {
          if (established) this.requestAccessValidation(true);
          this.scheduleRetry(token, generation, error, established);
        }
      }
    });
    try {
      await connection.start();
      if (
        !closed && this.connection === connection &&
        valid()
      ) {
        established = true;
        this.connected.set(true);
        this.clearRetry();
        // Recover even when the initial handshake failed before any established
        // connection could report a loss. The HTTP authority is still decisive.
        if (scheduled) this.requestAccessValidation();
      } else await this.closeConnection();
    } catch (error) {
      if (this.connection === connection) await this.closeConnection();
      if (valid()) this.scheduleRetry(token, generation, error);
      throw error;
    }
  }
}
