import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { firstValueFrom } from "rxjs";
import { PedagoraAccessApiService } from "../../../core/access/pedagora-access-api.service";
import { ReferentialApiStoreService } from "../../../core/api-data/referential-api-store.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { RealtimeService } from "../../../core/realtime/realtime.service";
import type { WorkspaceCohort } from "../../../core/models/workspace.models";

export interface CreatePromotionPayload {
  name: string;
  code?: string;
  startDate: string;
  endDate: string;
  studentCount: number;
  managerUserId: string;
  manager: string;
  referentialVersionId: string;
  status: WorkspaceCohort["status"];
}

interface TeamOption {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
}

@Component({
  selector: "app-create-promotion-drawer",
  imports: [ReactiveFormsModule, TranslatePipe],
  templateUrl: "./create-promotion-drawer.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreatePromotionDrawerComponent {
  private readonly referentialStore = inject(ReferentialApiStoreService);
  private readonly accessApi = inject(PedagoraAccessApiService);
  private readonly realtime = inject(RealtimeService);

  readonly open = input(false);
  readonly saving = input(false);
  readonly saveError = input("");
  readonly organizationName = input("");
  readonly siteName = input("");
  readonly programId = input("");
  readonly contextIssue = input("");
  readonly referentialLoading = this.referentialStore.loading;
  readonly referentialLoadError = this.referentialStore.loadError;
  readonly programName = input("");
  readonly closed = output<void>();
  readonly promotionCreated = output<CreatePromotionPayload>();
  readonly submitted = signal(false);
  readonly team = signal<TeamOption[]>([]);
  readonly teamLoading = signal(false);

  readonly referentials = computed(() =>
    this.referentialStore.items().filter(
      (item) => !!this.programId() && item.programApiId === this.programId() && item.status === "active",
    ),
  );

  readonly form = new FormGroup({
    autoCode: new FormControl(true, { nonNullable: true }),
    code: new FormControl("", { nonNullable: true }),
    name: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(80)],
    }),
    startDate: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    endDate: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    studentCount: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1)],
    }),
    managerUserId: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    referentialVersionId: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    status: new FormControl<WorkspaceCohort["status"]>("planned", {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  constructor() {
    effect(() => {
      if (!this.open()) {
        untracked(() => this.resetForm());
        return;
      }
      untracked(() => void this.refreshCreationSources());
    });

    effect(() => {
      const event = this.realtime.lastEvent();
      if (!this.open() || !event?.typeKey.startsWith("pedagora.access.member.")) return;
      untracked(() => void this.loadTeam());
    });
  }

  @HostListener("document:keydown.escape")
  onEscape(): void {
    if (this.open()) this.requestClose();
  }

  requestClose(): void {
    if (this.saving()) return;
    this.submitted.set(false);
    this.closed.emit();
  }

  submit(): void {
    if (this.saving() || this.contextIssue() || this.referentialLoading() || this.referentialLoadError()) return;
    this.submitted.set(true);
    if (this.form.invalid || this.codeError() || this.hasInvalidDates() ||
        !this.referentials().some((version) => version.id === this.form.controls.referentialVersionId.value) ||
        !this.team().some((member) => member.id === this.form.controls.managerUserId.value)) {
      this.form.markAllAsTouched();
      return;
    }

    const raw = this.form.getRawValue();
    raw.status = this.derivedStatus();
    const manager = this.team().find((member) => member.id === raw.managerUserId);
    this.promotionCreated.emit({
      ...raw,
      code: raw.autoCode ? undefined : raw.code.trim(),
      manager: manager ? this.fullName(manager) : "",
    });
    // Parent closes only after the server confirms persistence; preserve form on 4xx/5xx.
  }

  codeError(): string {
    if (this.form.controls.autoCode.value) return "";
    const code = this.form.controls.code.value.trim();
    if (!code) return "promotions.copy.validation.codeRequired";
    return /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/.test(code) ? "" : "promotions.copy.validation.codeFormat";
  }

  /** Informational calendar status; final decision is recalculated by the API. */
  derivedStatus(): WorkspaceCohort["status"] {
    const { startDate, endDate } = this.form.getRawValue();
    if (!startDate || !endDate || endDate < startDate) return "planned";
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const part = (key: string) => parts.find((item) => item.type === key)?.value ?? "";
    const parisDate = `${part("year")}-${part("month")}-${part("day")}`;
    return parisDate < startDate ? "planned" : parisDate > endDate ? "completed" : "active";
  }

  hasInvalidDates(): boolean {
    const { startDate, endDate } = this.form.getRawValue();
    return Boolean(startDate && endDate && endDate < startDate);
  }

  showRequired(
    controlName:
      | "name"
      | "startDate"
      | "endDate"
      | "studentCount"
      | "managerUserId"
      | "referentialVersionId"
      | "status",
  ): boolean {
    const control = this.form.controls[controlName];
    return (this.submitted() || control.touched) && control.hasError("required");
  }

  showStudentCountError(): boolean {
    const control = this.form.controls.studentCount;
    return (this.submitted() || control.touched) && control.hasError("min");
  }

  fullName(member: TeamOption): string {
    return this.text(member.name) || `${this.text(member.firstName)} ${this.text(member.lastName)}`.trim();
  }

  private async refreshCreationSources(): Promise<void> {
    await this.referentialStore.reload();
    const firstReferential = this.referentials()[0];
    const currentReferential = this.form.controls.referentialVersionId.value;
    if (!currentReferential || !this.referentials().some((item) => item.id === currentReferential))
      this.form.controls.referentialVersionId.setValue(firstReferential && this.referentials().length === 1 ? firstReferential.id : "", { emitEvent: false });
    await this.loadTeam();
  }

  private async loadTeam(): Promise<void> {
    this.teamLoading.set(true);
    try {
      const page = await this.accessApi.membersWithRole("pedagogical_manager");
      const members = (page ?? [])
        .filter((account) => account.status === "Active" && !account.isInvitation)
        .map((account) => ({
          id: this.text(account.id),
          firstName: this.text(account.firstName),
          lastName: this.text(account.lastName),
          name: `${this.text(account.firstName)} ${this.text(account.lastName)}`.trim() || this.text(account.email),
        }))
        .filter((member) => member.id && this.fullName(member));
      this.team.set(members);
      const current = this.form.controls.managerUserId.value;
      if (!current || !members.some((member) => member.id === current))
        this.form.controls.managerUserId.setValue("", { emitEvent: false });
    } catch {
      this.team.set([]);
      this.form.controls.managerUserId.setValue("", { emitEvent: false });
    } finally {
      this.teamLoading.set(false);
    }
  }

  private resetForm(): void {
    this.form.reset({
      autoCode: true,
      code: "",
      name: "",
      startDate: "",
      endDate: "",
      studentCount: 0,
      managerUserId: "",
      referentialVersionId: this.referentials().length === 1 ? this.referentials()[0].id : "",
      status: "planned",
    });
    this.submitted.set(false);
  }

  private text(value: unknown): string {
    return typeof value === "string" ? value : "";
  }
}
