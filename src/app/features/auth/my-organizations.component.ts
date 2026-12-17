import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthTokenStore } from "../../core/session/auth-token.store";
import { Router } from '@angular/router';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { OidcApplicationSessionService, OidcWorkspace } from '../../core/oidc/oidc-application-session.service';

@Component({
  standalone: true,
  imports: [FormsModule, TranslatePipe],
  template: `
    <main class="min-h-screen bg-slate-50 p-5 sm:p-10">
      <section class="mx-auto max-w-xl rounded-2xl bg-white border border-slate-200 p-6 space-y-5">
        <h1 class="text-2xl font-bold text-slate-900">{{ 'myOrganizations.title' | t }}</h1>
        @if (error()) { <p role="alert" class="rounded-lg bg-amber-50 p-3 text-amber-900">{{ error() | t }}</p> }
        @if (busy()) { <p role="status">{{ 'myOrganizations.loading' | t }}</p> }
        @for (workspace of workspaces(); track workspace.id) {
          <button type="button" [disabled]="busy()" (click)="open(workspace.id)" class="block w-full text-left rounded-lg border p-4 hover:bg-blue-50 disabled:opacity-50">
            <span class="font-semibold">{{ workspace.label }}</span>
            @for (role of workspace.roles ?? []; track role) {
              <span class="ml-2 inline-flex text-xs text-slate-600">{{ roleKey(role) | t }}</span>
            }
            @if (workspace.id === current()) { <span class="ml-2 text-sm text-blue-700">{{ 'myOrganizations.current' | t }}</span> }
          </button>
        }
        @if (enabled()) {
          <form (ngSubmit)="create()" class="space-y-3 border-t pt-4">
            <h2 class="font-semibold">{{ 'myOrganizations.create' | t }}</h2>
            <p class="text-sm text-slate-600">{{ 'myOrganizations.description' | t }}</p>
            @if (status() === 'pending') { <p role="status">{{ 'myOrganizations.pending' | t }}</p> }
            @else if (status() === 'failed') { <p role="alert">{{ 'myOrganizations.failed' | t }}</p> }
            @else {
              @if (status() === 'completed') { <p role="status" class="text-green-700">{{ 'myOrganizations.completed' | t }}</p> }
              <label for="additionalName" class="block text-sm">{{ 'oidcRegistration.name' | t }}</label>
              <input id="additionalName" name="name" [(ngModel)]="name" required maxlength="200" [disabled]="busy()" class="w-full rounded-lg border p-3">
              <button type="submit" [disabled]="busy() || !name.trim()" class="rounded-lg bg-blue-800 text-white px-4 py-2 disabled:opacity-50">{{ 'myOrganizations.create' | t }}</button>
            }
          </form>
        }
        @if (reauth()) {
          <button type="button" [disabled]="busy()" (click)="renew()" class="rounded border px-4 py-2">{{ 'oidcRegistration.reauthenticate' | t }}</button>
        }
        <button type="button" [disabled]="busy()" (click)="refresh()" class="rounded border px-4 py-2">{{ 'oidcGate.retry' | t }}</button>
        @if (current()) { <button type="button" [disabled]="busy()" (click)="open(current())" class="rounded border px-4 py-2">{{ 'myOrganizations.back' | t }}</button> }
      </section>
    </main>
  `
})
export class MyOrganizationsComponent implements OnInit, OnDestroy {
  private readonly session = inject(OidcApplicationSessionService);
  private readonly tokens = inject(AuthTokenStore);
  private readonly router = inject(Router);
  readonly workspaces = signal<OidcWorkspace[]>([]);
  readonly current = signal('');
  readonly busy = signal(false);
  readonly enabled = signal(false);
  readonly status = signal('');
  readonly error = signal('');
  readonly reauth = signal(false);
  roleKey(role: string): string {
    const code = role.split('.').pop()?.toLowerCase();
    const keys: Record<string, string> = {
      organizationadministrator: "owner", organizationdirection: "organization_direction",
      sitedirection: "site_direction", pedagogicalmanager: "pedagogical_manager",
      trainer: "trainer", student: "student", jury: "jury", secretariat: "secretariat",
      readonly: "read_only", internshiptutor: "internship_tutor"
    };
    return "myOrganizations.roles." + (keys[code ?? ""] ?? "member");
  }
  name = '';
  private requestId = '';
  private requestName = '';
  private timer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  ngOnInit(): void {
    if (!this.tokens.isOidc()) { void this.router.navigateByUrl('/choisir-espace', {replaceUrl: true}); return; }
    void this.refresh();
  }
  ngOnDestroy(): void { this.destroyed = true; clearTimeout(this.timer); }
  private poll(): void {
    clearTimeout(this.timer);
    if (!this.destroyed && this.status() === 'pending') this.timer = setTimeout(() => void this.refresh(), 2500);
  }
  async refresh(): Promise<void> {
    if (!this.tokens.isOidc() || this.busy() || this.destroyed) return;
    this.busy.set(true);
    try {
      const result = await this.session.restore();
      if (!result) {
        if (!await this.session.resumeAfterReload('/mes-organisations')) await this.router.navigateByUrl('/connexion');
        return;
      }
      if (this.destroyed) return;
      this.workspaces.set(result.workspaces.filter(w => w.active !== false));
      this.current.set(result.selectedWorkspaceId ?? '');
      const state = await this.session.additionalOrganizationState();
      if (this.destroyed) return;
      this.enabled.set(state.enabled);
      this.status.set(state.status ?? '');
      if (state.status === 'completed' && state.organizationId && !this.workspaces().some(w => w.id === state.organizationId)) {
        this.error.set('myOrganizations.unavailable'); // do not claim access to an undiscoverable organization
      }
      this.poll();
    } catch { if (!this.destroyed) { this.error.set('myOrganizations.unavailable'); this.poll(); } }
    finally { this.busy.set(false); }
  }
  async create(): Promise<void> {
    const name = this.name.trim();
    if (this.busy() || !this.enabled() || !name || this.status() === 'pending' || this.status() === 'failed') return;
    this.busy.set(true); this.error.set(''); this.reauth.set(false);
    if (!this.requestId || this.requestName !== name) { this.requestId = crypto.randomUUID(); this.requestName = name; }
    try {
      await this.session.createAdditionalOrganization(name, this.requestId);
      this.name = ''; this.requestId = ''; this.status.set('pending');
    } catch (e) {
      if (e instanceof Error && ['APPLICATION_ENROLLMENT_RECENT_AUTH_REQUIRED','APPLICATION_ENROLLMENT_MFA_PROOF_REQUIRED'].includes(e.message)) {
        this.reauth.set(true); this.error.set('oidcRegistration.recentAuth');
      } else this.error.set('myOrganizations.unavailable');
    } finally { this.busy.set(false); }
    if (!this.reauth()) await this.refresh();
  }
  async open(id: string): Promise<void> {
    if (this.busy() || !this.workspaces().some(w => w.id === id)) return;
    this.busy.set(true); this.error.set('');
    try {
      const result = await this.session.selectWorkspace(id);
      if (!result.businessSessionEstablished || !result.permissionsResolved || result.selectedWorkspaceId !== id) throw new Error('context');
      await this.router.navigateByUrl('/accueil');
    } catch { this.error.set('myOrganizations.unavailable'); }
    finally { this.busy.set(false); }
  }
  async renew(): Promise<void> {
    this.busy.set(true);
    try { await this.session.reauthenticateForEnrollment('/mes-organisations'); }
    catch { this.error.set('myOrganizations.unavailable'); }
    finally { this.busy.set(false); }
  }
}
