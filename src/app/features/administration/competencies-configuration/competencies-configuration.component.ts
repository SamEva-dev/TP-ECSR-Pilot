import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, input, untracked, DestroyRef } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { ReferentialApiStoreService } from "../../../core/api-data/referential-api-store.service";
import { SkillsApiStoreService } from "../../../core/api-data/skills-api-store.service";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { LearningApiService } from "../../../core/learning/learning-api.service";
import type { CompetencyDefinitionDto } from "../../../core/learning/learning.models";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";

import { AccessPolicyService } from "../../../core/access/access-policy.service";
import { SessionService } from "../../../core/session/session.service";
import { RealtimeService } from "../../../core/realtime/realtime.service";
import { apiErrorCode } from "../../../core/errors/api-error-code";

type Draft = { id?: string; parentId: string; code: string; title: string; kind: string; sortOrder: number; active: boolean; evaluationCriteria: string };

@Component({
  selector: "app-competencies-configuration",
  imports: [FormsModule, RouterLink, TranslatePipe],
  templateUrl: "./competencies-configuration.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompetenciesConfigurationComponent {
  readonly workspace = inject(WorkspaceContextService);
  private readonly referentials = inject(ReferentialApiStoreService);
  private readonly api = inject(LearningApiService);
  private readonly skills = inject(SkillsApiStoreService);
  readonly versionId = input<string | null>(null);
  readonly selectedVersion = signal("");
  private readonly access = inject(AccessPolicyService);
  private readonly session = inject(SessionService);
  private readonly realtime = inject(RealtimeService);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly loadFailed = signal(false);
  private destroyed = false;
  private editorScope = "";
  private loadedScope = "";
  private contextGeneration = 0;
  readonly items = signal<CompetencyDefinitionDto[]>([]);
  readonly loading = signal(false);
  readonly editorOpen = signal(false);
  readonly submitted = signal(false);
  readonly deleteOpen = signal(false);
  readonly pendingDelete = signal<CompetencyDefinitionDto | null>(null);
  readonly query = signal("");
  draft: Draft = this.emptyDraft();
  private loadSequence = 0;

  readonly candidates = computed(() => {
    const level = this.workspace.activeLevel();
    if (level === "cohort") return this.referentials.items().filter(x => x.apiId === this.workspace.cohort()?.referentialVersionId);
    if (level !== "program") return [];
    const p = this.workspace.program();
    return p ? this.referentials.items().filter(x => x.programApiId === p.apiId || x.programId === p.id) : [];
  });
  readonly selected = computed(() => {
    const explicit = this.versionId();
    return (explicit !== null ? this.referentials.items() : this.candidates()).find(x => x.apiId === (explicit ?? this.selectedVersion())) ?? null;
  });
  readonly referentialVersionId = computed(() => this.selected()?.apiId ?? "");
  readonly canEdit = computed(() => this.access.can("administration.manage") && this.selected()?.status === "draft");
  readonly scope = computed(() => JSON.stringify([this.session.session()?.userId, this.session.session()?.organizationId, this.workspace.selection(), this.referentialVersionId(), this.access.can("administration.manage"), this.selected()?.status]));
  readonly contextReady = computed(() => !!this.referentialVersionId());
  readonly roots = computed(() => this.items().filter(x => !x.parentId).sort((a,b) => a.sortOrder-b.sortOrder || a.code.localeCompare(b.code)));
  readonly activeCount = computed(() => this.items().filter(x => x.active).length);
  readonly filteredRoots = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return this.roots();
    return this.roots().filter(root => root.code.toLowerCase().includes(q) || root.title.toLowerCase().includes(q) || this.children(root.id).some(c => c.code.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)));
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.destroyed = true; ++this.loadSequence; });
    effect(() => {
      const scope = this.scope();
      const v = this.referentialVersionId();
      untracked(() => {
        ++this.contextGeneration; this.loadedScope = "";
        this.editorOpen.set(false); this.cancelDelete(); this.items.set([]);
        this.error.set(""); this.loadFailed.set(false); this.busy.set(false);
        void this.reload(v, scope);
      });
    });
    effect(() => {
      const event = this.realtime.lastEvent();
      if (event && /^pedagora\.(learning\.competency|catalog\.referential)/.test(event.typeKey)) {
        untracked(() => { if (!this.busy()) void this.reload(); });
      }
    });
  }
  children(parentId: string) { return this.items().filter(x => x.parentId === parentId).sort((a,b) => a.sortOrder-b.sortOrder || a.code.localeCompare(b.code)); }
  updateQuery(e: Event) { this.query.set((e.target as HTMLInputElement).value ?? ""); }
  readyToEdit() { return this.session.hasValidToken() && this.loadedScope === this.scope() && this.canEdit() && !this.busy() && !this.loading() && !this.loadFailed(); }
  openCreate(parentId = "") {
    if (!this.readyToEdit()) return;
    this.editorScope = this.scope(); this.error.set(""); this.submitted.set(false);
    const next = this.items().length ? Math.max(...this.items().map(x => x.sortOrder ?? 0)) + 1 : 10;
    this.draft = { ...this.emptyDraft(), parentId, sortOrder: next }; this.editorOpen.set(true);
  }
  openEdit(item: CompetencyDefinitionDto) {
    if (!this.readyToEdit() || !this.items().some(x => x.id === item.id)) return;
    this.editorScope = this.scope(); this.error.set(""); this.submitted.set(false);
    this.draft = { id:item.id, parentId:item.parentId ?? "", code:item.code, title:item.title, kind:item.kind.toLowerCase(), sortOrder:item.sortOrder, active:item.active, evaluationCriteria:item.evaluationCriteria ?? "" }; this.editorOpen.set(true);
  }
  closeEditor() { if (!this.busy()) this.editorOpen.set(false); }
  fieldError(field: "code" | "title" | "sortOrder" | "parentId" | "evaluationCriteria" | "kind"): string {
    const d = this.draft;
    switch (field) {
      case "code":
        if (!d.code.trim()) return "competencyConfig.validation.codeRequired";
        if (d.code.trim().length > 80) return "competencyConfig.validation.codeLength";
        if (this.items().some(x => x.id !== d.id && x.code.trim().toUpperCase() === d.code.trim().toUpperCase())) return "competencyConfig.validation.codeConflict";
        return "";
      case "title": return !d.title.trim() ? "competencyConfig.validation.titleRequired" : d.title.trim().length > 300 ? "competencyConfig.validation.titleLength" : "";
      case "sortOrder": return d.sortOrder == null || !Number.isInteger(Number(d.sortOrder)) || Number(d.sortOrder) < 0 || Number(d.sortOrder) > 2147483647 ? "competencyConfig.validation.orderInvalid" : "";
      case "parentId": return d.parentId && (d.parentId === d.id || !this.roots().some(x => x.id === d.parentId) || (!!d.id && !!this.children(d.id).length)) ? "competencyConfig.validation.parentInvalid" : "";
      case "evaluationCriteria": return d.evaluationCriteria.length > 8000 ? "competencyConfig.criteriaTooLong" : "";
      case "kind": return ["learning", "professional", "transversal"].includes(d.kind) ? "" : "competencyConfig.validation.kindInvalid";
    }
  }
  visibleFieldError(field: Parameters<CompetenciesConfigurationComponent["fieldError"]>[0], touched: boolean | null): string {
    return this.submitted() || touched === true ? this.fieldError(field) : "";
  }
  validDraft() {
    return !this.fieldError("code") && !this.fieldError("title") && !this.fieldError("sortOrder") && !this.fieldError("parentId") && !this.fieldError("evaluationCriteria") && !this.fieldError("kind");
  }
  async save() {
    if (!this.editorOpen() || this.editorScope !== this.scope()) return;
    this.submitted.set(true);
    this.error.set("");
    if (!this.validDraft() || !this.readyToEdit()) return;
    const d = this.draft;
    const body = { parentId:d.parentId || null, code:d.code.trim(), title:d.title.trim(), kind:d.kind, sortOrder:Number(d.sortOrder), active:d.active, evaluationCriteria:d.evaluationCriteria };
    await this.mutate(v => d.id ? firstValueFrom(this.api.updateCompetency(v,d.id,body)) : firstValueFrom(this.api.createCompetency(v,body)), "competencyConfig.api.saveError");
  }
  async toggle(item: CompetencyDefinitionDto) {
    if (!this.items().some(x => x.id === item.id)) return;
    await this.mutate(v => firstValueFrom(this.api.updateCompetency(v,item.id,{parentId:item.parentId ?? null,code:item.code,title:item.title,kind:item.kind,sortOrder:item.sortOrder,active:!item.active})), "competencyConfig.api.saveError");
  }
  requestDelete(item: CompetencyDefinitionDto) {
    if (!this.readyToEdit() || !this.items().some(x => x.id === item.id) || this.children(item.id).length) return;
    this.editorScope = this.scope(); this.error.set(""); this.pendingDelete.set(item); this.deleteOpen.set(true);
  }
  cancelDelete(){ this.pendingDelete.set(null); this.deleteOpen.set(false); }
  async confirmDelete(){
    const item=this.pendingDelete();
    if (!item || this.editorScope !== this.scope() || !this.items().some(x => x.id === item.id)) return;
    await this.mutate(v => firstValueFrom(this.api.deleteCompetency(v,item.id)), "competencyConfig.api.deleteError");
  }
  private async mutate(action: (version: string) => Promise<unknown>, fallback: string) {
    if (!this.readyToEdit()) return;
    const v = this.referentialVersionId(), scope = this.scope(), generation = this.contextGeneration;
    this.busy.set(true); this.error.set("");
    try {
      const result = await action(v);
      if (result === false) throw new Error("Mutation rejected");
      if (this.destroyed || generation !== this.contextGeneration || scope !== this.scope()) return;
      this.editorOpen.set(false); this.cancelDelete();
      await this.reload(v, scope);
      if (this.destroyed || generation !== this.contextGeneration || scope !== this.scope()) return;
      this.skills.refreshContext(); void this.referentials.reload();
    } catch (error) {
      if (this.destroyed || generation !== this.contextGeneration || scope !== this.scope()) return;
      const code = apiErrorCode(error);
      this.error.set(code === "COMPETENCY_CODE_CONFLICT" ? "competencyConfig.validation.codeConflict" : code === "COMPETENCY_CODE_REQUIRED" ? "competencyConfig.validation.codeRequired" : code === "COMPETENCY_TITLE_REQUIRED" ? "competencyConfig.validation.titleRequired" : code === "COMPETENCY_PARENT_INVALID" ? "competencyConfig.validation.parentInvalid" : code === "COMPETENCY_KIND_INVALID" ? "competencyConfig.validation.kindInvalid" : code === "COMPETENCY_CRITERIA_TOO_LONG" ? "competencyConfig.criteriaTooLong" : code === "REFERENTIAL_COMPETENCIES_READ_ONLY" ? "competencyConfig.readOnly" : fallback);
    } finally { if (!this.destroyed && generation === this.contextGeneration && scope === this.scope()) this.busy.set(false); }
  }
  async reload(v = this.referentialVersionId(), scope = this.scope()) {
    const seq = ++this.loadSequence;
    if (!v || !this.session.hasValidToken() || !this.access.can("administration.manage")) { this.items.set([]); this.loading.set(false); return; }
    this.loading.set(true); this.loadFailed.set(false);
    try {
      const rows = await firstValueFrom(this.api.getCompetencyCatalog(v));
      if (!this.destroyed && seq === this.loadSequence && scope === this.scope()) { this.items.set(Array.isArray(rows) ? rows : []); this.loadedScope = scope; }
    } catch {
      if (!this.destroyed && seq === this.loadSequence && scope === this.scope()) { this.items.set([]); this.loadFailed.set(true); }
    } finally { if (!this.destroyed && seq === this.loadSequence && scope === this.scope()) this.loading.set(false); }
  }
  private emptyDraft():Draft{return {parentId:"",code:"",title:"",kind:"learning",sortOrder:0,active:true,evaluationCriteria:""};}
}
