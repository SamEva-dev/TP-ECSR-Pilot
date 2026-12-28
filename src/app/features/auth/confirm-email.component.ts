import { HttpBackend, HttpClient } from "@angular/common/http";
import { DestroyRef, computed } from "@angular/core";
import { environment } from "../../environments/environment";
import { TranslateService } from "../../core/i18n/translate.service";
import labels from "../billing/billing.json";
import { PublicLanguageSwitchComponent } from "../../shared/ui/public-language-switch.component";
import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { AuthGateService } from "../../core/session/auth-gate.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";

@Component({
  selector: "app-confirm-email",
  standalone: true,
  imports: [PublicLanguageSwitchComponent, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="min-h-screen bg-[var(--ecsr-page)] flex items-center justify-center p-6">
      <section class="w-full max-w-xl rounded-2xl border border-[#d7dde6] bg-white p-8 text-center shadow-sm">
        <app-public-language-switch />
        <div class="mx-auto flex size-16 items-center justify-center rounded-full bg-orange-100 text-[#e96c00]">
          <i class="ph ph-envelope-simple-check text-3xl" aria-hidden="true"></i>
        </div>
        <h1 class="mt-5 text-3xl font-bold text-[#102847]">{{ 'auth.confirmEmail.title' | t }}</h1>
        @if (working()) {
          <p class="mt-4 text-[#49627d]" role="status">{{ checkout() ? t().preparing : ('auth.confirmEmail.verifying' | t) }}</p>
        } @else if (success()) {
          <p class="mt-4 text-[#49627d]" role="status">{{ checkout() ? t().retry : ('auth.confirmEmail.verified' | t) }}</p>
        } @else {
          <p class="mt-4 text-red-700" role="alert">{{ 'auth.confirmEmail.invalid' | t }}</p>
        }
        @if(!working()){
        <a [routerLink]="['/connexion']" [queryParams]="{ email: email || undefined, returnUrl: checkout() ? '/abonnement' : undefined }"
           class="mt-7 inline-flex min-h-12 items-center justify-center rounded-lg bg-[#ff7000] px-7 font-semibold text-white">
          {{ 'auth.confirmEmail.backToLogin' | t }}
        </a>
        }
      </section>
    </main>
  `,
})
export class ConfirmEmailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly authGate = inject(AuthGateService);
  readonly email = this.route.snapshot.queryParamMap.get("email") ?? "";
  private readonly http = new HttpClient(inject(HttpBackend));
  private readonly destroy = inject(DestroyRef);
  private readonly root = environment.apiBaseUrl + "/api/public/billing/registration/";
  private readonly lang = inject(TranslateService);
  readonly t = computed(()=>labels[this.lang.locale()]);
  readonly checkout = signal(false);
  readonly working = signal(true);
  readonly success = signal(false);

  constructor() {
    void this.confirm();
  }

  private async confirm(): Promise<void> {
    const token = this.route.snapshot.queryParamMap.get("token") ?? "";
    if (!this.email || !token) {
      this.working.set(false);
      return;
    }
    try {
      let result: {success:boolean;ticket?:string};
      try {
        result = await firstValueFrom(this.http.post<{success:boolean;ticket?:string}>(
          this.root+"confirm", {email:this.email,token}));
      } catch (error) {
        const status=(error as {status?:number}).status;
        if(status && status<500 && status!==404)throw error;
        // Preserve the usual email validation path if the billing API is unavailable.
        result=await firstValueFrom(this.authGate.validateEmail(this.email,token));
      }
      this.success.set(result.success===true);
      if(!result.success || !result.ticket || this.destroy.destroyed)return;
      this.checkout.set(true);
      window.history.replaceState(window.history.state,"",window.location.pathname);
      for(let attempt=0;attempt<30 && !this.destroy.destroyed;attempt++){
        const next=await firstValueFrom(this.http.post<{pending?:boolean;url?:string}>(
          this.root+"resume",{ticket:result.ticket}));
        if(this.destroy.destroyed)return;
        if(next.pending){await new Promise<void>(resolve=>setTimeout(resolve,2000));continue;}
        if(next.url && new URL(next.url).origin==="https://checkout.stripe.com")
          window.location.replace(next.url);
        return;
      }
    } catch {
      // A failure to start payment must never invalidate a verified email.
      if(!this.checkout())this.success.set(false);
    } finally { this.working.set(false); }
  }
}
