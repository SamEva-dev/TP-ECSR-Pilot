import { Component, ChangeDetectionStrategy, DestroyRef, output, effect, inject, input, signal, computed, untracked } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { apiErrorCode } from "../../../core/errors/api-error-code";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { environment } from "../../../environments/environment";

type Volume = { code: string; label: string; category: string; hours: number | null; mandatory: boolean };
type Placement = { code: string; label: string; hours: number | null; mandatory: boolean; objective: string | null };
type Requirements = { volumes: Volume[]; placements: Placement[] };
interface Result { versionId: string; revision: number; totalHours: number; requirements: Requirements; }
@Component({ selector: "app-referential-requirements", imports: [FormsModule, TranslatePipe], templateUrl: "./referential-requirements.component.html", changeDetection: ChangeDetectionStrategy.OnPush })
export class ReferentialRequirementsComponent {
  readonly versionId = input.required<string>();
  readonly editable = input(false);
  readonly section = input.required<"hours" | "stages">();
  readonly categories = ["classroom", "driving", "internship", "assessment", "other"];
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  readonly data = signal<Result | null>(null);
  readonly draft = signal<Requirements | null>(null);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly saved = signal(false);
  readonly changed = output<void>();
  readonly scope = computed(() => {
    const s = this.session.session();
    return s?.userId && this.session.hasValidToken() && this.versionId() ? JSON.stringify([s.userId, s.organizationId, this.workspace.selection(), this.versionId(), this.editable(), this.section()]) : "";
  });
  readonly submitted = signal(false);
  readonly valid = computed(() => {
    const d = this.draft(), r = this.data(); if (!d || !r) return false;
    return d.volumes.length <= 100 && d.placements.length <= 100
      && d.volumes.every((_, i) => !this.rowHasError("hours", i))
      && d.placements.every((_, i) => !this.rowHasError("stages", i))
      && this.allocated() <= r.totalHours;
  });
  fieldError(section: "hours" | "stages", index: number, field: "code" | "label" | "hours" | "category" | "objective"): string {
    const d = this.draft(); if (!d) return "";
    const rows = section === "hours" ? d.volumes : d.placements;
    const row = rows[index]; if (!row) return "";
    switch (field) {
      case "code": {
        const code = row.code.trim();
        if (!code) return "trainingRequirements.codeRequired";
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(code)) return "trainingRequirements.codeFormat";
        if (rows.some((x, i) => i !== index && x.code.trim().toUpperCase() === code.toUpperCase())) return "trainingRequirements.codeDuplicate";
        return "";
      }
      case "label": return !row.label.trim() ? "trainingRequirements.labelRequired" : row.label.trim().length > 300 ? "trainingRequirements.labelLength" : "";
      case "hours": return row.hours == null ? "trainingRequirements.hoursRequired" : !Number.isInteger(row.hours) || row.hours < 1 || row.hours > 100000 ? "trainingRequirements.hoursRange" : "";
      case "category": return "category" in row && !this.categories.includes(row.category) ? "trainingRequirements.categoryRequired" : "";
      case "objective": return "objective" in row && (row.objective?.trim().length ?? 0) > 2000 ? "trainingRequirements.objectiveLength" : "";
    }
  }
  private rowHasError(section: "hours" | "stages", index: number): boolean {
    return !!(this.fieldError(section, index, "code") || this.fieldError(section, index, "label") || this.fieldError(section, index, "hours") || this.fieldError(section, index, section === "hours" ? "category" : "objective"));
  }
  visibleFieldError(section: "hours" | "stages", index: number, field: Parameters<ReferentialRequirementsComponent["fieldError"]>[2]): string {
    return this.submitted() ? this.fieldError(section, index, field) : "";
  }
  readonly remaining = computed(() => (this.data()?.totalHours ?? 0) - this.allocated());
  readonly allocated = computed(() => (this.draft()?.volumes ?? this.data()?.requirements.volumes ?? []).reduce((n,x) => n + (x.hours ?? 0), 0));
  private request = 0;
  constructor() {
    inject(DestroyRef).onDestroy(() => ++this.request);
    effect(() => { const scope = this.scope(); untracked(() => { ++this.request; this.data.set(null); this.draft.set(null); this.submitted.set(false); this.error.set(""); this.saved.set(false); this.busy.set(false); if (scope) void this.load(); }); });
  }
  private url() { return `${environment.apiBaseUrl}/api/v1/referential-versions/${encodeURIComponent(this.versionId())}/training-requirements`; }
  private current(n: number, scope: string) { return n === this.request && scope === this.scope(); }
  async load() {
    const scope = this.scope(); if (!scope || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set(""); this.saved.set(false); this.draft.set(null); this.submitted.set(false);
    try { const r = await firstValueFrom(this.http.get<Result>(this.url())); if (this.current(n, scope)) this.data.set(r); }
    catch { if (this.current(n, scope)) { this.data.set(null); this.error.set("loadError"); } }
    finally { if (this.current(n, scope)) this.busy.set(false); }
  }
  begin() { const r = this.data(); if (r && this.editable() && !this.busy()) { this.draft.set(structuredClone(r.requirements)); this.submitted.set(false); this.error.set(""); this.saved.set(false); } }
  cancel() { if (!this.busy()) { this.draft.set(null); this.submitted.set(false); this.error.set(""); } }
  add() { if (!this.editable() || this.busy()) return; this.draft.update(d => !d ? null : this.section() === "hours" ? { ...d, volumes: [...d.volumes, {code:"", label:"", category:"classroom", hours:null, mandatory:true}] } : { ...d, placements: [...d.placements, {code:"", label:"", hours:null, mandatory:true, objective:null}] }); }
  remove(i: number) { if (!this.editable() || this.busy()) return; this.draft.update(d => !d ? null : this.section() === "hours" ? {...d, volumes:d.volumes.filter((_,j)=>j!==i)} : {...d, placements:d.placements.filter((_,j)=>j!==i)}); }
  volume(i: number, patch: Partial<Volume>) { if (!this.editable() || this.busy()) return; this.draft.update(d => d ? {...d, volumes:d.volumes.map((x,j)=>i===j?{...x,...patch}:x)} : null); }
  placement(i: number, patch: Partial<Placement>) { if (!this.editable() || this.busy()) return; this.draft.update(d => d ? {...d, placements:d.placements.map((x,j)=>i===j?{...x,...patch}:x)} : null); }
  async save() {
    const d = this.draft(), r = this.data(), scope = this.scope();
    if (!d || !r || !scope || !this.editable() || this.busy()) return;
    this.submitted.set(true);
    if (!this.valid()) return;
    const n = ++this.request; this.busy.set(true); this.error.set("");
    try {
      const result = await firstValueFrom(this.http.put<Result>(this.url(), { expectedRevision: r.revision, requirements: d }));
      if (this.current(n, scope)) { this.data.set(result); this.draft.set(null); this.submitted.set(false); this.saved.set(true); this.changed.emit(); }
    } catch (e: unknown) {
      if (this.current(n, scope)) this.error.set(["COMMON_CONCURRENCY_CONFLICT", "REFERENTIAL_VERSION_NOT_DRAFT"].includes(apiErrorCode(e)) || (e as {status?: number})?.status === 409 ? "conflict" : "saveError");
    } finally { if (this.current(n, scope)) this.busy.set(false); }
  }
}
