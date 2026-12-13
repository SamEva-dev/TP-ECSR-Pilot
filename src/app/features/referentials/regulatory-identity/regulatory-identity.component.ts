import { Component, ChangeDetectionStrategy, DestroyRef, output, effect, inject, input, signal, computed, untracked } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { TranslatePipe } from "../../../core/i18n/translate.pipe";
import { SessionService } from "../../../core/session/session.service";
import { WorkspaceContextService } from "../../../core/workspace/workspace-context.service";
import { environment } from "../../../../environments/environment";

type Identity = Record<"registry" | "qualificationLevel" | "certifier" | "nsfCode" | "formacode" | "previousCertificationCode" | "officialSource" | "regulatoryFrom" | "regulatoryTo", string | null>;
interface Result { versionId: string; revision: number; certificationCode: string | null; identity: Identity; }
@Component({ selector: "app-regulatory-identity", imports: [FormsModule, TranslatePipe], templateUrl: "./regulatory-identity.component.html", changeDetection: ChangeDetectionStrategy.OnPush })
export class RegulatoryIdentityComponent {
  readonly versionId = input.required<string>();
  readonly editable = input(false);
  readonly ecsr = input(false);
  readonly motorcycle = input(false);
  readonly heavyVehicle = input(false);
  readonly dea = input(false);
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly workspace = inject(WorkspaceContextService);
  readonly data = signal<Result | null>(null);
  readonly draft = signal<Identity | null>(null);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly saved = signal(false);
  readonly changed = output<void>();
  readonly fields = [
    { key: "registry", max: 80 }, { key: "qualificationLevel", max: 80 }, { key: "certifier", max: 240 },
    { key: "nsfCode", max: 80 }, { key: "formacode", max: 80 }, { key: "previousCertificationCode", max: 80 }, { key: "officialSource", max: 1000 },
    { key: "regulatoryFrom", max: 10 }, { key: "regulatoryTo", max: 10 }
  ] as const;
  readonly scope = computed(() => {
    const s = this.session.session();
    return s?.userId && this.session.hasValidToken() && this.versionId() ? JSON.stringify([s.userId, s.organizationId, this.workspace.selection(), this.versionId(), this.editable()]) : "";
  });
  readonly valid = computed(() => {
    const d = this.draft();
    return !!d && this.fields.every(f => (d[f.key]?.trim().length ?? 0) <= f.max) && (!d.regulatoryFrom || !d.regulatoryTo || d.regulatoryFrom <= d.regulatoryTo);
  });
  private request = 0;
  constructor() {
    inject(DestroyRef).onDestroy(() => ++this.request);
    effect(() => { const scope = this.scope(); untracked(() => { ++this.request; this.data.set(null); this.draft.set(null); this.error.set(""); this.saved.set(false); this.busy.set(false); if (scope) void this.load(); }); });
  }
  private url() { return `${environment.apiBaseUrl}/api/v1/referential-versions/${encodeURIComponent(this.versionId())}/regulatory-identity`; }
  private current(n: number, scope: string) { return n === this.request && scope === this.scope(); }
  async load() {
    const scope = this.scope(); if (!scope || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set(""); this.saved.set(false); this.draft.set(null);
    try { const r = await firstValueFrom(this.http.get<Result>(this.url())); if (this.current(n, scope)) this.data.set(r); }
    catch { if (this.current(n, scope)) { this.data.set(null); this.error.set("loadError"); } }
    finally { if (this.current(n, scope)) this.busy.set(false); }
  }
  begin() { const r = this.data(); if (r && this.editable() && !this.busy()) { this.draft.set({...r.identity}); this.error.set(""); this.saved.set(false); } }
  cancel() { if (!this.busy()) { this.draft.set(null); this.error.set(""); } }
  change(key: keyof Identity, value: string) { if (this.editable() && !this.busy()) this.draft.update(d => d ? {...d, [key]: value || null} : null); }
  async applyEcsrTemplate() {
    const r = this.data(), scope = this.scope();
    if (!r || !scope || !this.ecsr() || r.certificationCode?.toUpperCase() !== "RNCP41862" || !this.editable() || this.draft() || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set("");
    try {
      const result = await firstValueFrom(this.http.post<Result>(`${this.url()}/ecsr-template`, { expectedRevision: r.revision }));
      if (this.current(n, scope)) { this.data.set(result); this.saved.set(true); this.changed.emit(); }
    } catch (e: unknown) {
      if (this.current(n, scope)) this.error.set((e as {status?: number})?.status === 409 ? "conflict" : "saveError");
    } finally { if (this.current(n, scope)) this.busy.set(false); }
  }
  async applyMotorcycleTemplate() {
    const r = this.data(), scope = this.scope();
    if (!r || !scope || !this.motorcycle() || !["RNCP41862BC03", "RNCP41862"].includes(r.certificationCode?.toUpperCase() ?? "") || !this.editable() || this.draft() || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set("");
    try {
      const result = await firstValueFrom(this.http.post<Result>(`${this.url()}/motorcycle-template`, { expectedRevision: r.revision }));
      if (this.current(n, scope)) { this.data.set(result); this.saved.set(true); this.changed.emit(); }
    } catch (e: unknown) {
      if (this.current(n, scope)) this.error.set((e as {status?: number})?.status === 409 ? "conflict" : "saveError");
    } finally { if (this.current(n, scope)) this.busy.set(false); }
  }
  async applyHeavyVehicleTemplate() {
    const r = this.data(), scope = this.scope();
    if (!r || !scope || !this.heavyVehicle() || !["RNCP41862BC04", "RNCP41862"].includes(r.certificationCode?.toUpperCase() ?? "") || !this.editable() || this.draft() || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set("");
    try {
      const result = await firstValueFrom(this.http.post<Result>(`${this.url()}/heavy-vehicle-template`, { expectedRevision: r.revision }));
      if (this.current(n, scope)) { this.data.set(result); this.saved.set(true); this.changed.emit(); }
    } catch (e: unknown) {
      if (this.current(n, scope)) this.error.set((e as {status?: number})?.status === 409 ? "conflict" : "saveError");
    } finally { if (this.current(n, scope)) this.busy.set(false); }
  }
  async applyDeaTemplate() {
    const r = this.data(), scope = this.scope();
    if (!r || !scope || !this.dea() || !["RNCP36542"].includes(r.certificationCode?.toUpperCase() ?? "") || !this.editable() || this.draft() || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set("");
    try {
      const result = await firstValueFrom(this.http.post<Result>(`${this.url()}/dea-template`, { expectedRevision: r.revision }));
      if (this.current(n, scope)) { this.data.set(result); this.saved.set(true); this.changed.emit(); }
    } catch (e: unknown) {
      if (this.current(n, scope)) this.error.set((e as {status?: number})?.status === 409 ? "conflict" : "saveError");
    } finally { if (this.current(n, scope)) this.busy.set(false); }
  }
  async save() {
    const d = this.draft(), r = this.data(), scope = this.scope();
    if (!d || !r || !scope || !this.editable() || !this.valid() || this.busy()) return;
    const n = ++this.request; this.busy.set(true); this.error.set("");
    try {
      const result = await firstValueFrom(this.http.put<Result>(this.url(), { expectedRevision: r.revision, identity: d }));
      if (this.current(n, scope)) { this.data.set(result); this.draft.set(null); this.saved.set(true); this.changed.emit(); }
    } catch (e: unknown) {
      if (this.current(n, scope)) this.error.set((e as {status?: number})?.status === 409 ? "conflict" : "saveError");
    } finally { if (this.current(n, scope)) this.busy.set(false); }
  }
}
