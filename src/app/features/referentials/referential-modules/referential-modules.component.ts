import { Component, ChangeDetectionStrategy, DestroyRef, output, effect, inject, input, signal, computed, untracked } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { environment } from "../../../environments/environment";

interface Result { versionId: string; revision: number; enabledModules: string[]; programModules: string[]; }
@Component({ selector: "app-referential-modules", imports: [FormsModule, TranslatePipe], templateUrl: "./referential-modules.component.html", changeDetection: ChangeDetectionStrategy.OnPush })
export class ReferentialModulesComponent {
  readonly versionId = input.required<string>();
  readonly editable = input(false);
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  readonly data = signal<Result | null>(null);
  readonly draft = signal<string[] | null>(null);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly saved = signal(false);
  readonly changed = output<void>();
  readonly scope = computed(() => {
    const s = this.session.session();
    return s?.userId && this.session.hasValidToken() && this.versionId() ? JSON.stringify([s.userId, s.organizationId, this.workspace.selection(), this.versionId(), this.editable()]) : "";
  });
  readonly valid = computed(() => { const d = this.draft(); const r = this.data(); return !!d?.length && !!r && d.every(x => r.programModules.includes(x)); });
  readonly missingModules = computed(() => {
    const r = this.data(); if (!r) return [];
    const selected = this.draft() ?? r.enabledModules;
    return r.programModules.filter(x => !selected.some(y => y.toLowerCase() === x.toLowerCase()));
  });
  private request = 0;
  constructor() {
    inject(DestroyRef).onDestroy(() => ++this.request);
    effect(() => { const scope = this.scope(); untracked(() => { ++this.request; this.data.set(null); this.draft.set(null); this.error.set(""); this.saved.set(false); this.busy.set(false); if (scope) void this.load(); }); });
  }
  private url() { return `${environment.apiBaseUrl}/api/v1/referential-versions/${encodeURIComponent(this.versionId())}/modules`; }
  private current(n: number, scope: string) { return n === this.request && scope === this.scope(); }
  async load() {
    const scope = this.scope(); if (!scope || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set(""); this.saved.set(false); this.draft.set(null);
    try { const r = await firstValueFrom(this.http.get<Result>(this.url())); if (this.current(n, scope)) this.data.set(r); }
    catch { if (this.current(n, scope)) { this.data.set(null); this.error.set("loadError"); } }
    finally { if (this.current(n, scope)) this.busy.set(false); }
  }
  begin() { const r = this.data(); if (r && this.editable() && !this.busy()) { this.draft.set([...r.enabledModules]); this.error.set(""); this.saved.set(false); } }
  cancel() { if (!this.busy()) { this.draft.set(null); this.error.set(""); } }
  toggle(key: string, checked: boolean) { if (this.editable() && !this.busy()) this.draft.update(d => d ? (checked ? [...new Set([...d, key])] : d.filter(x => x !== key)) : null); }
  copyProgram() { if (this.editable() && !this.busy() && this.data()) this.draft.set([...this.data()!.programModules]); }
  async save() {
    const d = this.draft(), r = this.data(), scope = this.scope();
    if (!d || !r || !scope || !this.editable() || !this.valid() || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set("");
    try {
      const result = await firstValueFrom(this.http.put<Result>(this.url(), { expectedRevision: r.revision, enabledModules: d }));
      if (this.current(n, scope)) { this.data.set(result); this.draft.set(null); this.saved.set(true); this.changed.emit(); }
    } catch (e: unknown) {
      if (this.current(n, scope)) this.error.set((e as {status?: number})?.status === 409 ? "conflict" : "saveError");
    } finally { if (this.current(n, scope)) this.busy.set(false); }
  }
}
