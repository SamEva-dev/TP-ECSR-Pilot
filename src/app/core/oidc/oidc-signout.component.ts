import { TranslatePipe } from '../i18n/translate.pipe';
import { TranslateService } from '../i18n/translate.service';
import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { OidcApplicationSessionService } from './oidc-application-session.service';

@Component({
  standalone: true,
  selector: 'itech-oidc-signout',
  imports: [CommonModule, TranslatePipe],
  template: `
    <main class="logout-page">
      <section class="logout-card" aria-labelledby="logout-title" [attr.aria-busy]="busy()">
        <h1 id="logout-title">{{ 'oidcShared.LOGOUT_TITLE' | t }}</h1>
        <p role="status" aria-live="polite" [class.warning]="failed()">{{ status() }}</p>
        <div class="choices" *ngIf="!callback && !remoteUnconfirmed()">
          <button type="button" class="primary" [disabled]="busy()" (click)="local()">
            <strong>{{ 'oidcShared.LOGOUT_LOCAL' | t }}</strong><small>{{ 'oidcShared.LOGOUT_LOCAL_HINT' | t }}</small>
          </button>
          <button type="button" class="secondary" [disabled]="busy()" (click)="global()">
            <strong>{{ 'oidcShared.closeCentralSession' | t }}</strong><small>{{ 'oidcShared.LOGOUT_GLOBAL_HINT' | t }}</small>
          </button>
        </div>
        <div class="choices" *ngIf="remoteUnconfirmed()">
          <button type="button" class="primary" [disabled]="busy()" (click)="returnToLogin()">{{ 'oidcShared.LOGOUT_BACK' | t }}</button>
          <button type="button" class="secondary" [disabled]="busy()" (click)="global()">{{ 'oidcShared.closeCentralSession' | t }}</button>
        </div>
        <p *ngIf="busy()" role="status">{{ 'oidcShared.LOGOUT_WORKING' | t }}</p>
      </section>
    </main>
  `,
  styles: [`
    :host { display:block; }
    .logout-page { min-height:100vh; display:grid; place-items:center; padding:24px; box-sizing:border-box; }
    .logout-card { width:min(100%,520px); box-sizing:border-box; border:1px solid #d6dee9; border-radius:20px; padding:clamp(24px,5vw,40px); background:#fff; color:#15243b; box-shadow:0 12px 32px #15243b12; }
    h1 { font-size:1.55rem; font-weight:700; margin:0 0 16px; }
    p { margin:0 0 18px; line-height:1.5; }
    .choices { display:grid; gap:12px; }
    button { padding:14px 18px; border-radius:12px; border:1px solid #d0dbe8; text-align:left; font:inherit; cursor:pointer; }
    .primary { background:#e65c00; border-color:#e65c00; color:white; }
    .secondary { background:#f7f9fc; color:#183d6b; }
    strong,small { display:block; } small { font-size:.84rem; margin-top:5px; }
    .warning { background:#fff5e7; border:1px solid #e6b778; border-radius:10px; padding:12px; color:#783b00; }
    button:disabled { opacity:.6; cursor:wait; } button:focus-visible { outline:3px solid #2563eb; outline-offset:3px; }
  `],
})
export class OidcSignoutComponent implements OnInit {
  private readonly translate = inject(TranslateService);
  private readonly session = inject(OidcApplicationSessionService);
  private readonly route = inject(ActivatedRoute);
  readonly busy = signal(false);
  readonly failed = signal(false);
  readonly remoteUnconfirmed = signal(false);
  readonly status = signal(this.translate.instant('oidcShared.LOGOUT_CHOICE'));
  readonly callback = this.route.snapshot.data['callback'] === true;

  ngOnInit(): void { if (this.callback) void this.finish(); }

  async local(): Promise<void> {
    if (this.busy() || this.remoteUnconfirmed()) return;
    await this.run(async () => { await this.session.clearLocal(); this.returnToLogin(); }, 'oidcShared.LOCAL_LOGOUT_FAILED');
  }

  async global(): Promise<void> {
    if (this.busy()) return;
    await this.run(() => this.session.signOutGlobally(), 'oidcShared.GLOBAL_LOGOUT_FAILED');
  }

  private async finish(): Promise<void> {
    await this.run(async () => { await this.session.completeGlobalSignOut(); this.returnToLogin(); }, 'oidcShared.LOGOUT_CALLBACK_ERROR');
  }

  private async run(action: () => Promise<void>, failureKey: string): Promise<void> {
    this.busy.set(true);
    this.failed.set(false);
    // Keep an earlier warning visible if the central redirect is retried.
    if (!this.remoteUnconfirmed()) this.status.set(this.translate.instant('oidcShared.LOGOUT_WORKING'));
    try { await action(); }
    catch (error) {
      this.failed.set(true);
      if (error instanceof Error && error.message === 'OIDC_REMOTE_REVOCATION_UNCONFIRMED') this.remoteUnconfirmed.set(true);
      this.status.set(this.translate.instant(this.remoteUnconfirmed() ? 'oidcShared.LOGOUT_REMOTE_UNCONFIRMED' : failureKey));
    } finally { this.busy.set(false); }
  }

  returnToLogin(): void { window.location.replace('/connexion'); }
}
