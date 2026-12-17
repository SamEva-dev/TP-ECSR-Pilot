import { safeAuthGateLandingUrl } from '@itech-core/authgate';
import { CommonModule } from '@angular/common';
import { TranslatePipe } from '../i18n/translate.pipe';
import { TranslateService } from '../i18n/translate.service';
import { oidcErrorKey } from './oidc-error-message';
import { FormsModule } from '@angular/forms';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { OidcApplicationSessionService, type OidcBusinessBootstrap } from './oidc-application-session.service';

/** Point d'entrée du vrai login OIDC (pas la page de test).
 * Refuse d'ouvrir le dashboard si la session métier n'est pas établie.
 */
@Component({
  standalone: true,
  selector: 'itech-oidc-application-gate',
  imports: [CommonModule, FormsModule, TranslatePipe],
  template: `
    <main class="min-h-screen flex items-center justify-center p-6 bg-slate-950 text-white">
      <section class="max-w-lg w-full p-7 rounded-xl border border-slate-700 bg-slate-900 space-y-4">
        <h1 class="text-xl font-semibold">{{ 'oidcGate.title' | t }}</h1>
        <p role="status" class="text-sm text-slate-300">{{ status() | t }}</p>
        <ul *ngIf="result()?.workspaces?.length" class="space-y-2">
          <li *ngFor="let workspace of result()!.workspaces">
            <button type="button" [disabled]="busy() || workspace.active === false"
                    (click)="choose(workspace.id)"
                    class="w-full rounded-lg border border-slate-500 p-3 text-left disabled:opacity-50">
              {{ workspace.label }}
            </button>
          </li>
        </ul>
        <form *ngIf="(registrationState() === 'available' || registrationState() === 'pending' || registrationState() === 'recovery')" (ngSubmit)="registerOrganization()" class="space-y-3 rounded-lg border border-teal-700 p-4">
          <p class="text-sm font-semibold">{{ (registrationState() === 'recovery' ? 'oidcRegistration.recoveryTitle' : 'oidcRegistration.title') | t }}</p>
          <p class="text-sm text-slate-300">{{ (registrationState() === 'recovery' ? 'oidcRegistration.recoveryDescription' : registrationState() === 'pending' ? 'oidcRegistration.pending' : 'oidcRegistration.description') | t }}</p>
          <label for="oidcOrganization" class="block text-sm">{{ 'oidcRegistration.name' | t }}</label>
          <input id="oidcOrganization" name="organizationName" maxlength="200" required [(ngModel)]="organizationName"
                 [disabled]="busy() || registrationState() === 'pending' || registrationState() === 'recovery'" class="w-full rounded-md bg-slate-800 border border-slate-600 p-3 text-white" />
          <button type="submit" [disabled]="busy() || !organizationName.trim()" class="rounded-lg bg-teal-500 px-4 py-2 text-slate-950 font-medium disabled:opacity-50">
            {{ (registrationState() === 'recovery' ? 'oidcRegistration.recover' : registrationState() === 'pending' ? 'oidcRegistration.resume' : 'oidcRegistration.create') | t }}
          </button>
        </form>
        <p *ngIf="registrationState() === 'processing'" role="status" class="text-sm text-teal-200">{{ 'oidcRegistration.processing' | t }}</p>
        <p *ngIf="registrationState() === 'review'" role="alert" class="text-sm text-amber-300">{{ 'oidcRegistration.review' | t }}</p>
        <p *ngIf="operationId()" class="text-xs break-all">{{ 'oidcRegistration.operation' | t }} : {{ operationId() }}</p>
        <button *ngIf="reauthRequired()" type="button" [disabled]="busy()" (click)="reauthenticate()" class="rounded-lg border border-teal-400 px-4 py-2">{{ 'oidcRegistration.reauthenticate' | t }}</button>
        <p *ngIf="registrationError()" role="alert" class="text-sm text-amber-300">{{ registrationError() | t }}</p>
        <form *ngIf="showInvitation()" (ngSubmit)="acceptInvitation()" class="space-y-3 rounded-lg border border-slate-700 p-4">
          <p class="text-sm text-slate-200">{{ 'oidcGate.invitationPrompt' | t }}</p>
          <label for="oidcInvitation" class="block text-sm">{{ 'oidcGate.invitationToken' | t }}</label>
          <input id="oidcInvitation" name="invitationToken" type="text" autocomplete="off"
                 maxlength="4096" [disabled]="busy()" [(ngModel)]="invitationToken"
                 class="w-full rounded-md bg-slate-800 border border-slate-600 p-3 text-white" />
          <button type="submit" [disabled]="busy() || !invitationToken.trim()"
                  class="rounded-lg bg-teal-500 px-4 py-2 text-slate-950 font-medium disabled:opacity-50">
            {{ 'oidcGate.acceptInvitation' | t }}
          </button>
        </form>
        <button *ngIf="!busy() && retryable()" type="button" (click)="retry()"
                class="rounded-lg border border-teal-400 text-teal-200 px-4 py-2 font-medium">
          {{ 'oidcGate.retry' | t }}
        </button>
        <button *ngIf="!busy() && result()" type="button" (click)="manageOrganizations()" class="rounded-lg border border-slate-500 px-4 py-2">
          {{ 'myOrganizations.title' | t }}
        </button>
        <button *ngIf="!busy()" type="button" (click)="login()" class="rounded-lg bg-sky-500 text-slate-950 px-4 py-2 font-medium">
          {{ 'oidcGate.back' | t }}
        </button>
      </section>
    </main>
  `,
})
export class OidcApplicationGateComponent implements OnInit {
  private readonly session = inject(OidcApplicationSessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly status = signal('oidcGate.initializing');
  readonly busy = signal(false);
  readonly result = signal<OidcBusinessBootstrap | null>(null);
  readonly showInvitation = signal(false);
  readonly retryable = signal(false);
  private readonly translate = inject(TranslateService);
  readonly registrationState = signal<'available' | 'pending' | 'recovery' | 'processing' | 'review' | 'blocked'>('blocked');
  readonly registrationError = signal('');
  readonly operationId = signal('');
  readonly reauthRequired = signal(false);
  organizationName = '';
  invitationToken = '';
  private requestedReturn = '/accueil';

  ngOnInit(): void { void this.start(); }

  private async start(): Promise<void> {
    this.busy.set(true);
    try {
      if (location.pathname === '/auth/callback') {
        const completed = await this.session.complete();
        this.requestedReturn = completed.returnUrl;
        await this.apply(completed.response);
      } else {
        this.requestedReturn = this.route.snapshot.queryParamMap.get('returnUrl') ?? '/accueil';
        const restored = await this.session.restore();
        if (restored) await this.apply(restored);
        else { this.status.set('oidcGate.noSession'); await this.router.navigateByUrl('/connexion', { replaceUrl: true }); }
      }
    } catch (error) {
      this.status.set(this.errorStatus(error instanceof Error ? error.message : 'OIDC_AUTH_ERROR'));
      this.retryable.set(await this.session.canResumeCallback().catch(() => false));
    } finally { this.busy.set(false); }
  }

  async retry(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.retryable.set(false);
    this.status.set('oidcGate.checking');
    try {
      // A completed no_access response is not a transport failure: reload
      // business membership after an administrator granted access. No code replay.
      if (this.result()?.state === 'no_access') {
        const refreshed = await this.session.restore();
        if (!refreshed) throw new Error('OIDC_SESSION_EXPIRED');
        await this.apply(refreshed);
      } else {
        // complete() reuses a stored OIDC user once code/state were consumed;
        // it never submits the authorization code a second time.
        const completed = await this.session.complete();
        this.requestedReturn = completed.returnUrl;
        await this.apply(completed.response);
      }
    } catch (error) {
      this.status.set(this.errorStatus(error instanceof Error ? error.message : 'OIDC_AUTH_ERROR'));
      this.retryable.set(await this.session.canResumeCallback().catch(() => false));
    } finally { this.busy.set(false); }
  }

  async choose(workspaceId: string): Promise<void> {
    this.busy.set(true);
    try { await this.apply(await this.session.selectWorkspace(workspaceId)); }
    catch (e) { this.status.set(this.errorStatus(e instanceof Error ? e.message : 'OIDC_CONTEXT_ERROR')); }
    finally { this.busy.set(false); }
  }

  async acceptInvitation(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const result = await this.session.acceptInvitation(this.invitationToken);
      this.invitationToken = '';
      await this.apply(result);
    } catch (error) {
      this.status.set(this.errorStatus(error instanceof Error ? error.message : 'PEDAGORA_INVITATION_FAILED'));
    } finally { this.busy.set(false); }
  }

  manageOrganizations(): void { void this.router.navigateByUrl("/mes-organisations"); }

  login(): void { void this.router.navigateByUrl('/connexion', { replaceUrl: true }); }

  async registerOrganization(): Promise<void> {
    if (this.busy() || !['available', 'pending', 'recovery'].includes(this.registrationState())) return;
    this.busy.set(true);
    this.registrationError.set('');
    try { await this.apply(await this.session.registerOrganization(this.organizationName)); }
    catch (error) {
      if (error instanceof Error && ['APPLICATION_ENROLLMENT_RECENT_AUTH_REQUIRED', 'APPLICATION_ENROLLMENT_MFA_PROOF_REQUIRED'].includes(error.message)) {
        this.reauthRequired.set(true);
        this.registrationError.set('oidcRegistration.recentAuth');
        return;
      }
      // Re-bootstrap first: the server may already have committed the operation.
      try { const restored = await this.session.restore(); if (restored) await this.apply(restored); } catch { /* retry remains available */ }
      this.registrationError.set('oidcRegistration.failed');
    } finally { this.busy.set(false); }
  }

  async reauthenticate(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try { await this.session.reauthenticateForEnrollment(this.requestedReturn); }
    catch { this.registrationError.set('oidcRegistration.unavailable'); }
    finally { this.busy.set(false); }
  }

  private errorStatus(code: string): string {
    return oidcErrorKey(code, key => this.translate.instant(key));
  }

  private async apply(result: OidcBusinessBootstrap): Promise<void> {
    this.registrationState.set('blocked');
    this.operationId.set('');
    this.reauthRequired.set(false);
    this.registrationError.set('');
    this.result.set(result);
    // A missing membership is not authorization; eligibility is verified by the server.
    this.showInvitation.set(result.state === 'no_access' || result.state === 'onboarding_required');
    if (result.state === 'no_access') {
      this.status.set('oidcGate.noAccess');
      this.retryable.set(true);
      try {
        const eligibility = await this.session.organizationRegistrationState();
        this.registrationState.set(eligibility.state);
        this.operationId.set(eligibility.operationId ?? '');
        if (eligibility.state === 'pending' || eligibility.state === 'recovery') this.organizationName = eligibility.organizationName ?? '';
        if (eligibility.state === 'recovery') this.status.set('oidcRegistration.recoveryDescription');
        else if (eligibility.state === 'available' || eligibility.state === 'pending') this.status.set('oidcRegistration.noAccess');
        else if (eligibility.state === 'processing' || eligibility.state === 'review') this.status.set('oidcRegistration.' + eligibility.state);
      } catch { this.registrationError.set('oidcRegistration.unavailable'); }
      return;
    }
    this.retryable.set(false);
    if (result.state === 'select_workspace' && result.workspaces.length) {
      this.status.set('oidcGate.chooseWorkspace');
      return;
    }
    if (result.businessSessionEstablished !== true || result.permissionsResolved !== true) {
      // Les API de S08-S10 indiquent explicitement false : aucun accès au dashboard.
      this.status.set('oidcGate.incomplete');
      return;
    }
    // The guard will independently enforce the API-resolved business session.
    void this.router.navigateByUrl(safeAuthGateLandingUrl(this.requestedReturn, '/accueil'), { replaceUrl: true })
      .catch(() => this.status.set(this.errorStatus('OIDC_NAVIGATION_FAILED')));
  }
}
