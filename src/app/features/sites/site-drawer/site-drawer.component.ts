import {
  ChangeDetectionStrategy,
  Component,
  signal,
  inject,
  effect,
  input,
  output,
} from "@angular/core";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { Router } from "@angular/router";
import { PedagoraAccessApiService } from "../../../core/access/pedagora-access-api.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import type {
  SiteFormValue,
  SiteOperationalStatus,
  SiteProfile,
} from "../../../core/models/sites.models";

@Component({
  selector: "app-site-drawer",
  imports: [ReactiveFormsModule, TranslatePipe],
  templateUrl: "./site-drawer.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SiteDrawerComponent {
  private readonly accessApi = inject(PedagoraAccessApiService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly router = inject(Router);
  readonly managersLoading = signal(false);
  readonly submissionError = signal<"manager" | "fields" | "loading" | null>(null);
  readonly managersLoadError = signal(false);
  readonly eligibleManagers = signal<{ id: string; name: string }[]>([]);
  private managerRequest = 0;
  private async loadManagers(): Promise<void> {
    const request = ++this.managerRequest;
    const context = this.workspace.organization()?.apiId;
    this.managersLoading.set(true);
    this.eligibleManagers.set([]);
    this.submissionError.set(null);
    this.managersLoadError.set(false);
    try {
      const accounts = await this.accessApi.membersWithRole("site_direction");
      if (request !== this.managerRequest || context !== this.workspace.organization()?.apiId || !this.open()) return;
      this.eligibleManagers.set(accounts.map(account => ({
        id: account.id,
        name: `${account.firstName ?? ""} ${account.lastName ?? ""}`.trim() || account.email,
      })));
    } catch {
      if (request === this.managerRequest) { this.eligibleManagers.set([]); this.managersLoadError.set(true); }
    } finally {
      if (request === this.managerRequest) this.managersLoading.set(false);
    }
  }

  readonly open = input(false);
  readonly saveError = input<string | null>(null);
  readonly creationBlocked = input(false);
  readonly site = input<SiteProfile | null>(null);
  readonly closed = output<void>();
  readonly saved = output<SiteFormValue>();

  readonly form = new FormGroup({
    code: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    name: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    city: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    address: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    postalCode: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    phone: new FormControl("", { nonNullable: true }),
    email: new FormControl("", {
      nonNullable: true,
      validators: [Validators.email],
    }),
    manager: new FormControl("", { nonNullable: true }),
    managerAuthGateUserId: new FormControl<string | null>(null),
    status: new FormControl<SiteOperationalStatus>("active", {
      nonNullable: true,
    }),
  });

  constructor() {
    effect(() => {
      if (!this.open()) { ++this.managerRequest; return; }
      const organization = this.workspace.organization()?.apiId;
      void organization;
      void this.loadManagers();
      const site = this.site();
      this.submissionError.set(null);
      this.form.reset({
        code: site?.code ?? "",
        name: site?.name ?? "",
        city: site?.city ?? "",
        address: site?.address ?? "",
        postalCode: site?.postalCode ?? "",
        phone: site?.phone ?? "",
        email: site?.email ?? "",
        manager: site?.manager ?? "",
        managerAuthGateUserId: site?.managerAuthGateUserId ?? null,
        status: site?.status ?? "active",
      });
    });
  }

  assignedManagerOutsideList(): boolean {
    const id = this.site()?.managerAuthGateUserId;
    return !!id && !this.eligibleManagers().some(manager => manager.id === id);
  }

  async manageResponsible(): Promise<void> {
    this.closed.emit();
    await this.router.navigate(["/acces"], { queryParams: { inviteRole: "site_direction" } });
  }

  submit(): void {
    if (!this.site() && this.creationBlocked()) return;
    this.submissionError.set(null);
    const selectedId = this.form.controls.managerAuthGateUserId.value;
    const selectedManager = this.eligibleManagers().find(x => x.id === selectedId);
    const existing = this.site();
    const preservingLegacyManager = !!existing && !existing.managerAuthGateUserId && !selectedId;
    const preservingAssignedManager = !!existing?.managerAuthGateUserId && selectedId === existing.managerAuthGateUserId;

    // Do not submit while the authoritative list of eligible managers is being refreshed.
    if (this.managersLoading()) {
      this.submissionError.set("loading");
      return;
    }

    const managerRequired = this.form.controls.status.value !== "inactive";
    const managerInvalid = managerRequired && !selectedManager && !preservingLegacyManager && !preservingAssignedManager;
    const managerControl = this.form.controls.managerAuthGateUserId;
    if (managerInvalid) {
      managerControl.setErrors({ ...(managerControl.errors ?? {}), required: true });
    } else if (managerControl.hasError("required")) {
      const { required: _required, ...remaining } = managerControl.errors ?? {};
      managerControl.setErrors(Object.keys(remaining).length ? remaining : null);
    }

    if (selectedManager) this.form.controls.manager.setValue(selectedManager.name);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.submissionError.set(managerInvalid ? "manager" : "fields");
      return;
    }
    this.saved.emit(this.form.getRawValue());
  }
}
