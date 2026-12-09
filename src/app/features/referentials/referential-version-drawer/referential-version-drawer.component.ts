import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AccessPolicyService } from "../../../core/access/access-policy.service";
import { ProgramApiStoreService } from "../../../core/api-data/program-api-store.service";
import { ReferentialApiStoreService } from "../../../core/api-data/referential-api-store.service";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import type { ReferentialVersionFormValue, TrainingReferential } from "../../../core/models/referentials.models";

type CatalogueState = "loading" | "error" | "unavailable" | "ready";
interface ProgramOption { apiId: string; name: string; }

@Component({
  selector: "app-referential-version-drawer",
  imports: [TranslatePipe, RouterLink],
  templateUrl: "./referential-version-drawer.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReferentialVersionDrawerComponent {
  private readonly programStore = inject(ProgramApiStoreService);
  private readonly referentialStore = inject(ReferentialApiStoreService);
  private readonly workspace = inject(WorkspaceContextService);
  private readonly session = inject(SessionService);
  private readonly accessPolicy = inject(AccessPolicyService);
  readonly open = input(false);
  readonly referentials = input<TrainingReferential[]>([]);
  readonly defaultSourceId = input("");
  readonly closed = output<void>();
  readonly saved = output<ReferentialVersionFormValue>();

  readonly canViewPrograms = computed(() => this.accessPolicy.can("programs.view"));
  readonly canManagePrograms = computed(() => this.accessPolicy.can("programs.manage"));
  readonly catalogueState = computed<CatalogueState>(() => {
    const session = this.session.session();
    const organizationId = this.workspace.organization()?.apiId;
    if (!session?.userId || !this.accessPolicy.can("referentials.manage") || this.workspace.isLocked()) return "unavailable";
    if (organizationId && (!session.organizationId || session.organizationId.toLowerCase() !== String(organizationId).toLowerCase())) return "unavailable";
    if (this.workspace.remoteWorkspaceError() || this.referentialStore.loadError() ||
        (this.canViewPrograms() && this.programStore.loadError())) return "error";
    if (!this.workspace.remoteWorkspaceLoaded() || !this.workspace.organization()?.apiId ||
        this.referentialStore.loading() || !this.referentialStore.remoteLoaded() ||
        (this.canViewPrograms() && (this.programStore.loading() || !this.programStore.remoteLoaded()))) return "loading";
    return "ready";
  });

  // Match the catalogue scope using server UUIDs, never reusable external keys.
  // An unlinked program is selectable only with the explicit server grant from
  // ORG-FIX-003 and only at organization level. The backend still authorizes POST.
  readonly programs = computed<ProgramOption[]>(() => {
    if (this.catalogueState() !== "ready") return [];
    const level = this.workspace.activeLevel();
    const selectedSite = this.workspace.site();
    const sites = level === "organization" ? this.workspace.sites() : selectedSite ? [selectedSite] : [];
    const offered = new Map<string, ProgramOption>();
    for (const site of sites) {
      for (const program of this.workspace.sitePrograms(site.id)) {
        if (typeof program.apiId === "string" && program.apiId && typeof program.name === "string") {
          offered.set(program.apiId, { apiId: program.apiId, name: program.name });
        }
      }
    }
    const selected = this.workspace.program()?.apiId;
    const inScope = (id: string) => level === "organization" || level === "site" || selected === id;
    // Referential-management grants need not imply programs.view. Preserve
    // access to versions of programs already exposed by the authorized workspace.
    if (!this.canViewPrograms()) return [...offered.values()].filter(program => inScope(program.apiId));
    return this.programStore.programs().filter(program => !!program.apiId && inScope(program.apiId) &&
      (offered.has(program.apiId) || (level === "organization" && program.canViewWithoutOffering === true)));
  });

  readonly programId = signal("");
  readonly sourceId = signal("");
  readonly initializeEcsr = signal(false);
  readonly version = signal("");
  readonly code = signal("");
  readonly effectiveFrom = signal("");
  readonly status = signal<ReferentialVersionFormValue["status"]>("draft");

  private readonly contextKey = computed(() => {
    const selection = this.workspace.selection();
    const session = this.session.session();
    return JSON.stringify([session?.userId ?? "", session?.organizationId ?? "", [...(session?.roles ?? [])].sort(),
      [...(session?.permissions ?? [])].sort(), this.workspace.organization()?.apiId ?? "", selection.organizationId,
      this.workspace.activeLevel(), selection.siteId, selection.programId, selection.cohortId]);
  });
  private readonly formContextKey = signal("");
  readonly effectiveProgramId = computed(() => this.programs().some(program => program.apiId === this.programId()) ? this.programId() : "");
  readonly sources = computed(() => {
    const selected = this.effectiveProgramId();
    return selected ? this.referentials().filter(item => item.programApiId === selected && !!item.apiId) : [];
  });
  readonly selectedSource = computed(() => this.sources().find(item => item.apiId === this.sourceId()));
  readonly canInitializeEcsr = computed(() => this.workspace.activeLevel() === "organization" &&
    this.selectedSource()?.familyCode?.toUpperCase() === "ROAD_EDUCATION");
  readonly requiresDraft = computed(() => true);
  readonly isDea = computed(() => {
    const program = this.programStore.programs().find(item => item.apiId === this.effectiveProgramId());
    return [this.selectedSource()?.familyCode, program?.familyCode].some(family => family?.toUpperCase() === "EMERGENCY_MEDICAL");
  });
  readonly canCreate = computed(() => this.open() && this.catalogueState() === "ready" &&
    this.formContextKey() === this.contextKey() && !!this.effectiveProgramId() && !!this.selectedSource() &&
    !!this.version().trim() && !!this.effectiveFrom() &&
    (!this.initializeEcsr() || (this.canInitializeEcsr() && this.code().trim().toUpperCase() === "RNCP41862")) &&
    (this.status() === "draft" || !this.requiresDraft()));

  private wasOpen = false;
  private openContextKey = "";
  private initialisePending = false;

  constructor() {
    effect(() => {
      const open = this.open();
      const key = this.contextKey();
      const state = this.catalogueState();
      if (!open) {
        this.wasOpen = false;
        this.initialisePending = false;
        return;
      }
      if (!this.wasOpen) {
        this.wasOpen = true;
        this.openContextKey = key;
        this.initialisePending = true;
        untracked(() => this.resetForm());
      }
      if (key !== this.openContextKey) {
        // Never carry a form/source into a different working context.
        this.initialisePending = false;
        untracked(() => { this.resetForm(); this.closed.emit(); });
        return;
      }
      if (this.initialisePending && state === "ready") {
        this.initialisePending = false;
        untracked(() => this.initialise(key));
      }
    });
  }

  setProgram(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.programId.set(this.programs().some(program => program.apiId === value) ? value : "");
    this.sourceId.set("");
    this.initializeEcsr.set(false);
    this.code.set("");
    this.status.set("draft");
  }
  setSource(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const source = this.sources().find(item => item.apiId === value);
    this.sourceId.set(source?.apiId ?? "");
    this.initializeEcsr.set(false);
    this.code.set(source?.certificationCode ?? source?.code ?? "");
    if (this.requiresDraft()) this.status.set("draft");
  }
  setInitializeEcsr(event: Event): void {
    const enabled = (event.target as HTMLInputElement).checked && this.canInitializeEcsr();
    this.initializeEcsr.set(enabled);
    const source = this.selectedSource();
    this.code.set(enabled ? "RNCP41862" : source?.certificationCode ?? source?.code ?? "");
  }
  setVersion(event: Event): void { this.version.set((event.target as HTMLInputElement).value); }
  setCode(event: Event): void { this.code.set((event.target as HTMLInputElement).value); }
  setEffectiveFrom(event: Event): void { this.effectiveFrom.set((event.target as HTMLInputElement).value); }
  setStatus(event: Event): void {
    this.status.set((event.target as HTMLSelectElement).value === "active" && !this.requiresDraft() ? "active" : "draft");
  }

  retryCatalogue(): void {
    if (this.catalogueState() !== "error") return;
    if (this.workspace.remoteWorkspaceError()) void this.workspace.reload();
    if (this.referentialStore.loadError()) this.referentialStore.retry();
    if (this.canViewPrograms() && this.programStore.loadError()) this.programStore.retry();
  }

  private resetForm(): void {
    this.formContextKey.set("");
    this.programId.set("");
    this.sourceId.set("");
    this.initializeEcsr.set(false);
    this.version.set("");
    this.code.set("");
    this.effectiveFrom.set("");
    this.status.set("draft");
  }

  private initialise(key: string): void {
    this.formContextKey.set(key);
    const programs = this.programs();
    const source = this.referentials().find(item => item.apiId === this.defaultSourceId() &&
      programs.some(program => program.apiId === item.programApiId));
    if (!source) {
      this.programId.set(programs.length === 1 ? programs[0].apiId : "");
      return;
    }
    this.programId.set(source.programApiId);
    this.sourceId.set(source.apiId);
    this.version.set(source.version);
    this.code.set(source.certificationCode ?? source.code ?? "");
  }

  submit(): void {
    const source = this.selectedSource();
    if (!this.canCreate() || !source) return;
    this.saved.emit({
      programId: source.programApiId,
      sourceReferentialId: source.apiId,
      ...(this.initializeEcsr() ? { initializeEcsr: true } : {}),
      version: this.version().trim(),
      code: this.code().trim(),
      effectiveFrom: this.effectiveFrom(),
      status: this.status(),
    });
  }
}
