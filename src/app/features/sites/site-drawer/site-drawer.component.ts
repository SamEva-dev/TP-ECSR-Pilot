import billingCopy from "../../billing/billing.json";
import { TranslateService } from "../../../core/i18n/translate.service";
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
import { siteFieldError, siteFields, siteApiField, type SiteField } from "./site-form-validation";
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
  private readonly language = inject(TranslateService);
  siteQuotaMessage(): string { return billingCopy[this.language.locale()].siteContact; }
  readonly saveError = input<string | null>(null);
  readonly creationBlocked = input(false);
  readonly site = input<SiteProfile | null>(null);
  readonly closed = output<void>();
  readonly saved = output<SiteFormValue>();

  readonly dismissedApiError = signal<string | null>(null);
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
    phone: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
    email: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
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
      this.dismissedApiError.set(null);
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

  managerRequired(): boolean { return this.form.controls.status.value !== "inactive"; }
  managerInvalid(): boolean {
    const id = this.form.controls.managerAuthGateUserId.value;
    return this.managerRequired() && (!id || (!this.eligibleManagers().some(x => x.id === id) && id !== this.site()?.managerAuthGateUserId));
  }
  localFieldError(field: SiteField): string {
    return siteFieldError(field, this.form.getRawValue(), this.workspace.organization()?.countryCode ?? "FR");
  }
  apiFieldError(field: SiteField | "managerAuthGateUserId"): string {
    const key = this.saveError();
    return key && key !== this.dismissedApiError() && siteApiField(key) === field ? key : "";
  }
  generalApiError(): string {
    const key = this.saveError();
    return key && key !== this.dismissedApiError() && !siteApiField(key) ? key : "";
  }
  fieldError(field: SiteField): string { return this.localFieldError(field) || this.apiFieldError(field); }
  managerError(): string {
    return (!this.managersLoading() && this.managerInvalid() ? "sites.validation.managerRequired" : "") || this.apiFieldError("managerAuthGateUserId");
  }
  clearFieldError(field: SiteField | "managerAuthGateUserId"): void {
    if (this.apiFieldError(field)) this.dismissedApiError.set(this.saveError());
    this.submissionError.set(null);
  }
  canSubmit(): boolean {
    return !!this.open() && (this.site() !== null || !this.creationBlocked()) && !this.managersLoading()
      && ["active", "attention", "inactive"].includes(this.form.controls.status.value)
      && !this.form.invalid && !siteFields.some(field => !!this.localFieldError(field)) && !this.managerInvalid();
  }
  submit(): void {
    if (!this.canSubmit()) return;
    this.dismissedApiError.set(null);
    this.submissionError.set(null);
    const selectedId = this.form.controls.managerAuthGateUserId.value;
    const selectedManager = this.eligibleManagers().find(x => x.id === selectedId);
    if (selectedManager) this.form.controls.manager.setValue(selectedManager.name);
    this.saved.emit(this.form.getRawValue());
  }
}
