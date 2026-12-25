import { Injectable, computed, effect, inject, signal } from "@angular/core";
import { SessionService } from "../session/session.service";
import { OrganizationAdministrationApiService, type OrganizationOnboardingStatus } from "./organization-administration-api.service";

@Injectable({ providedIn: "root" })
export class OnboardingFeedbackService {
  private readonly session = inject(SessionService);
  private readonly api = inject(OrganizationAdministrationApiService);
  readonly scope = computed(() => {
    const actor = this.session.session();
    return actor?.userId && actor.organizationId ? JSON.stringify([actor.userId, actor.organizationId]) : "";
  });
  private readonly revision = signal(0);
  private readonly snapshot = signal<{ scope: string; status: OrganizationOnboardingStatus | null; failed: boolean } | null>(null);
  private readonly rejectedScope = signal("");
  readonly status = computed(() => this.snapshot()?.scope === this.scope() ? this.snapshot()?.status ?? null : null);
  readonly blocked = computed(() => !!this.scope() && (this.rejectedScope() === this.scope() || this.status()?.ready === false));
  readonly unavailable = computed(() => this.snapshot()?.scope === this.scope() && this.snapshot()?.failed === true);
  constructor() {
    effect(cleanup => {
      const scope = this.scope();
      this.revision();
      if (!scope) return;
      const id = (JSON.parse(scope) as string[])[1];
      const sub = this.api.onboardingStatus(id).subscribe({
        next: status => {
          if (scope !== this.scope() || status.organizationId.toLowerCase() !== id.toLowerCase()) return;
          this.snapshot.set({ scope, status, failed: false });
          if (status.ready && this.rejectedScope() === scope) this.rejectedScope.set("");
        },
        error: () => { if (scope === this.scope()) this.snapshot.set({ scope, status: null, failed: true }); },
      });
      cleanup(() => sub.unsubscribe());
    });
  }
  refresh(): void { this.revision.update(n => n + 1); }
  reject(scope: string): void {
    if (!scope || scope !== this.scope()) return;
    this.rejectedScope.set(scope);
    this.refresh();
  }
}
