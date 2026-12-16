import { Injectable, Injector, effect, inject, signal } from "@angular/core";
import { NavigationStart, Router } from "@angular/router";
import { SessionService } from "../session/session.service";
import { WorkspaceContextService } from "../workspace/workspace-context.service";

export type ConfirmationTone = "danger" | "warning" | "success" | "info";
export interface ConfirmationOptions {
  message: string;
  titleKey?: string;
  confirmKey?: string;
  tone?: ConfirmationTone;
  subject?: string;
  detail?: string;
  acknowledgeOnly?: boolean;
}
interface PendingConfirmation { options: ConfirmationOptions; scope: string; resolve: (accepted: boolean) => void; }

@Injectable({ providedIn: "root" })
export class ConfirmationService {
  private readonly injector = inject(Injector);
  private readonly pending = signal<PendingConfirmation | null>(null);
  readonly current = this.pending.asReadonly();
  constructor() {
    inject(Router).events.subscribe(event => { if (event instanceof NavigationStart) this.finish(false); });
    effect(() => {
      const request = this.pending();
      if (request && request.scope !== this.scope()) this.finish(false);
    });
  }
  private scope(): string {
    const actor = this.injector.get(SessionService).session();
    const selection = this.injector.get(WorkspaceContextService).selection();
    return JSON.stringify([actor?.userId, actor?.organizationId, selection.organizationId, selection.siteId, selection.programId, selection.cohortId]);
  }
  ask(options: ConfirmationOptions): Promise<boolean> {
    // Never implicitly accept or replace a pending destructive request.
    if (this.pending()) return Promise.resolve(false);
    const scope = this.scope();
    return new Promise(resolve => this.pending.set({ options: { ...options }, scope, resolve }));
  }
  finish(accepted: boolean): void {
    const request = this.pending();
    if (!request) return;
    const valid = accepted && !request.options.acknowledgeOnly && request.scope === this.scope();
    this.pending.set(null);
    request.resolve(valid);
  }
}
