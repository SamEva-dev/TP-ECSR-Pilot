import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from "@angular/core";
import { WorkspaceContextOverlayService } from "../../core/workspace/workspace-context-overlay.service";
import { usesRoadBlocks } from "../../core/models/referential-presentation";
import { RouterLink } from "@angular/router";
import { ReferentialApiStoreService } from "../../core/api-data/referential-api-store.service";
import { ProgramApiStoreService } from "../../core/api-data/program-api-store.service";
import { AccessPolicyService } from "../../core/access/access-policy.service";
import { WorkspaceContextService } from "../../core/workspace/workspace-context.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import type {
  ReferentialStatus,
  ReferentialVersionFormValue,
} from "../../core/models/referentials.models";
import { ReferentialVersionDrawerComponent } from "./referential-version-drawer/referential-version-drawer.component";

@Component({
  selector: "app-referentials",
  imports: [RouterLink, TranslatePipe, ReferentialVersionDrawerComponent],
  templateUrl: "./referentials.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReferentialsComponent {
  readonly store = inject(ReferentialApiStoreService);
  private readonly accessPolicy = inject(AccessPolicyService);
  readonly canManage = computed(() => this.accessPolicy.can("referentials.manage"));
  private readonly programStore = inject(ProgramApiStoreService);
  readonly workspace = inject(WorkspaceContextService);
  readonly scopeProgramApiIds = computed(() => {
    const level = this.workspace.activeLevel();
    const sites = level === "organization" ? this.workspace.sites() : this.workspace.site() ? [this.workspace.site()!] : [];
    // External keys may be reused in different organizations. Match the
    // server program UUID, including for a newly created unlinked catalogue row.
    const ids = new Set<string>(sites.flatMap(site => this.workspace.sitePrograms(site.id)
      .map(program => program.apiId).filter((id): id is string => typeof id === "string" && !!id)));
    if (level === "organization") {
      for (const program of this.programStore.programs()) {
        if (program.canViewWithoutOffering === true && program.apiId) ids.add(program.apiId);
      }
    }
    const selected = this.workspace.program()?.apiId;
    if (level === "program" || level === "cohort") return new Set(selected && ids.has(selected) ? [selected] : []);
    return ids;
  });
  private readonly contextOverlay = inject(WorkspaceContextOverlayService);
  openWorkContext(): void { this.contextOverlay.requestOpen(); }
  readonly emptyMessage = computed(() => this.store.loadError() || this.workspace.remoteWorkspaceError() ? "contextGuidance.loadError" : this.store.loading() || !this.workspace.remoteWorkspaceLoaded() ? "contextGuidance.loading" : this.workspace.site() && !this.workspace.programs().length ? "contextGuidance.noPrograms" : this.scopedItems().length ? "contextGuidance.noResults" : "contextGuidance.noReferentials");
  readonly scopedItems = computed(() => this.store.items().filter(item => this.scopeProgramApiIds().has(item.programApiId)));
  readonly drawerOpen = signal(false);
  readonly query = signal("");
  readonly programId = signal("all");
  readonly status = signal<ReferentialStatus | "all">("all");

  get programs() {
    return this.programStore.programs().filter(program => this.scopeProgramApiIds().has(program.apiId));
  }

  readonly rows = computed(() => {
    const query = this.query().trim().toLowerCase();
    const programs = this.programs;
    return this.scopedItems()
      .map((referential) => ({
        ...referential,
        program: programs.find(
          (program) => program.apiId === referential.programApiId,
        ),
      }))
      .filter((item) => {
        const matchesQuery =
          !query ||
          `${item.name} ${item.code} ${item.version}`
            .toLowerCase()
            .includes(query);
        const matchesProgram =
          this.programId() === "all" || item.programId === this.programId();
        const matchesStatus =
          this.status() === "all" || item.status === this.status();
        return matchesQuery && matchesProgram && matchesStatus;
      });
  });

  readonly activeCount = computed(
    () => this.scopedItems().filter((item) => item.status === "active").length,
  );
  readonly draftCount = computed(
    () => this.scopedItems().filter((item) => item.status === "draft").length,
  );
  readonly archivedCount = computed(
    () =>
      this.scopedItems().filter((item) => item.status === "archived").length,
  );

  async saveVersion(value: ReferentialVersionFormValue): Promise<void> {
    if (!this.canManage() || !this.scopeProgramApiIds().has(value.programId) ||
        !this.scopedItems().some(item => item.apiId === value.sourceReferentialId && item.programApiId === value.programId)) return;
    const saved = await this.store.createVersion(value);
    if (saved) this.drawerOpen.set(false);
  }

  setQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }
  setProgram(event: Event): void {
    this.programId.set((event.target as HTMLSelectElement).value);
  }
  setStatus(event: Event): void {
    this.status.set(
      (event.target as HTMLSelectElement).value as ReferentialStatus | "all",
    );
  }

  roadBlocks(item: import("../../core/models/referentials.models").TrainingReferential): boolean {
    return usesRoadBlocks(item.familyCode, item.certificationCode);
  }

  competencyCount(item: import("../../core/models/referentials.models").TrainingReferential): number {
    return usesRoadBlocks(item.familyCode, item.certificationCode)
      ? item.competencies.reduce((sum, block) => sum + block.subCompetencies.length, 0)
      : item.competencies.length;
  }

  statusClass(status: ReferentialStatus): string {
    return status === "active"
      ? "bg-[#e6f7ec] text-[#1b8f4d]"
      : status === "draft"
        ? "bg-[#fff1d2] text-[#8b6100]"
        : "bg-[#eef1f5] text-[#667085]";
  }
}
