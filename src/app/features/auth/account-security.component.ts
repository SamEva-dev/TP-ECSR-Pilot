import { PasswordPolicyComponent } from './password-policy.component';
import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { RouterLink } from '@angular/router';
import { AuthTokenStore } from '../../core/session/auth-token.store';
import { SessionService } from '../../core/session/session.service';
import { AuthGateTokenResponse } from '../../core/session/auth-gate.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TranslateService } from '../../core/i18n/translate.service';
import { environment } from '../../environments/environment';

@Component({ standalone: true, imports: [PasswordPolicyComponent, ReactiveFormsModule, TranslatePipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mx-auto max-w-lg rounded-2xl border border-[#d7dde6] bg-white p-6 shadow-sm">
      <h1 class="text-xl font-bold text-[#102847]">{{ 'accountSecurity.title' | t }}</h1>
      @if (tokens.isOidc()) {
        <p class="my-4 text-sm text-slate-600">{{ 'accountSecurity.ssoHint' | t }}</p>
        <a [href]="centralUrl()" class="inline-block rounded-lg bg-[#2a64a2] px-4 py-3 text-white">{{ 'accountSecurity.openAuthGate' | t }}</a>
      } @else {
        <form [formGroup]="form" (ngSubmit)="save()" class="mt-5 space-y-4">
          <label for="current-password" class="block text-sm font-semibold">{{ 'accountSecurity.current' | t }}</label>
          <input id="current-password" type="password" autocomplete="current-password" formControlName="current" class="w-full rounded-lg border px-4 py-3" />
          <label for="new-password" class="block text-sm font-semibold">{{ 'accountSecurity.new' | t }}</label>
          <input id="new-password" type="password" autocomplete="new-password" formControlName="next" class="w-full rounded-lg border px-4 py-3" />
          <label for="confirm-password" class="block text-sm font-semibold">{{ 'accountSecurity.confirm' | t }}</label>
          <input id="confirm-password" type="password" autocomplete="new-password" formControlName="confirm" class="w-full rounded-lg border px-4 py-3" />
          <app-password-policy [control]="form.controls.next" purpose="change" (accepted)="passwordAccepted.set($event)" />
          @if (error()) { <p role="alert" class="text-sm text-red-700">{{ error() | t }}</p> }
          @if (success()) { <p role="status" class="text-sm text-green-700">{{ 'accountSecurity.success' | t }}</p> }
          <button type="submit" [disabled]="busy() || !passwordAccepted()" class="rounded-lg bg-[#2a64a2] px-4 py-3 text-white disabled:opacity-50">{{ 'accountSecurity.save' | t }}</button>
        </form>
      }
      <a routerLink="/" class="mt-4 block text-sm text-[#2a64a2]">{{ 'accountSecurity.back' | t }}</a>
    </section>` })
export class AccountSecurityComponent {
  readonly tokens = inject(AuthTokenStore);
  private readonly session = inject(SessionService);
  private readonly http = inject(HttpClient);
  private readonly translate = inject(TranslateService);
  readonly busy = signal(false);
  readonly passwordAccepted = signal(false);
  readonly error = signal('');
  readonly success = signal(false);
  readonly form = new FormGroup({
    current: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    next: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    confirm: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
  });
  centralUrl(): string {
    const url = new URL('/oidc/session/account-password', environment.authGateBaseUrl);
    url.searchParams.set('subject', this.session.session()?.userId ?? '');
    url.searchParams.set('lang', this.translate.locale());
    return url.href;
  }
  async save(): Promise<void> {
    if (this.busy() || this.tokens.isOidc() || !this.passwordAccepted()) return;
    this.error.set(''); this.success.set(false);
    const {current, next, confirm} = this.form.getRawValue();
    if (this.form.invalid) { this.error.set('accountSecurity.hint'); return; }
    if (next !== confirm) { this.error.set('accountSecurity.mismatch'); return; }
    if (next === current) { this.error.set('accountSecurity.different'); return; }
    const token = this.tokens.accessToken();
    const session = this.session.session();
    if (!token || !session || !this.session.hasValidToken()) { this.error.set('accountSecurity.expired'); return; }
    const remember = this.tokens.rememberMe();
    this.busy.set(true);
    try {
      // Explicit token binds this mutation to the current identity; no automatic retry.
      const response = await firstValueFrom(this.http.post<AuthGateTokenResponse>(
        `${environment.authGateBaseUrl}/api/Auth/change-password`,
        {currentPassword: current, newPassword: next}, {headers: {Authorization: `Bearer ${token}`}}));
      if (this.tokens.isOidc() || this.tokens.accessToken() !== token ||
          this.session.session()?.userId !== session.userId || this.session.session()?.organizationId !== session.organizationId) {
        this.error.set('accountSecurity.changedSession'); return;
      }
      if (!response.accessToken || !response.refreshToken) { this.error.set('accountSecurity.changedSession'); return; }
      this.tokens.setTokens(response.accessToken, response.refreshToken, remember);
      this.session.updateAuthenticatedToken(response.accessToken);
      this.success.set(true);
    } catch (e: unknown) {
      const status = (e as {status?: number})?.status;
      this.error.set(status === 400 ? 'accountSecurity.rejected' : status === 401 || status === 403 ? 'accountSecurity.expired' : 'accountSecurity.failed');
    } finally { this.form.reset(); this.busy.set(false); }
  }
}
