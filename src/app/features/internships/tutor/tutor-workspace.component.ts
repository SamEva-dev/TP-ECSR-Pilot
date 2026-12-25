import { DocumentApiService } from "../../../core/documents/document-api.service";
import type { DocumentDto, DocumentTypeDto } from "../../../core/documents/document.models";
import { TranslateService } from "../../../core/i18n/translate.service";
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, DestroyRef } from '@angular/core';
import { WorkplaceApiService } from '../../../core/workplace/workplace-api.service';
import type { WorkplacePeriodDto, WorkplaceActivityDto } from '../../../core/workplace/workplace.models';
import { SessionService } from '../../../core/session/session.service';
import { AccessPolicyService } from '../../../core/access/access-policy.service';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';

@Component({
  selector: 'app-tutor-workspace',
  standalone: true,
  imports: [TranslatePipe],
  templateUrl: './tutor-workspace.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TutorWorkspaceComponent {
  private readonly documentApi = inject(DocumentApiService);
  private readonly translate = inject(TranslateService);
  readonly personalDocuments = signal<DocumentDto[]>([]);
  readonly documentTypes = signal<DocumentTypeDto[]>([]);
  readonly documentError = signal(false);
  readonly documentBusy = signal(false);
  readonly documentSaved = signal(false);
  readonly personalType = signal('');
  readonly customType = signal('');
  readonly personalFile = signal<File | null>(null);
  readonly agreementFile = signal<File | null>(null);
  readonly canDeposit = computed(() => this.access.canOpenTutorWorkspace() && !!this.rows().length);
  typeLabel(type: DocumentTypeDto): string { return this.translate.locale() === 'fr' ? type.labelFr : type.labelEn; }
  readonly personalTypes = computed(() => this.documentTypes().filter(t => t.code !== 'STAGE_AGREEMENT'));
  setDocumentFile(event: Event, agreement: boolean): void {
    (agreement ? this.agreementFile : this.personalFile).set((event.target as HTMLInputElement).files?.[0] ?? null);
  }
  async loadDocuments(): Promise<void> {
    const context = this.context(); const generation = this.generation;
    if (!context || !this.access.canOpenTutorWorkspace()) return;
    try {
      const [docs, types] = await Promise.all([this.documentApi.list(), this.documentApi.types()]);
      if (this.destroyed || context !== this.context() || generation !== this.generation) return;
      this.personalDocuments.set(docs.filter(d => d.ownerType.toLowerCase() === 'tutor' && d.ownerId === this.session.session()?.userId));
      this.documentTypes.set(types);
    } catch { if (!this.destroyed && context === this.context() && generation === this.generation) this.documentError.set(true); }
  }
  async deposit(agreement: boolean): Promise<void> {
    const context = this.context(); const generation = this.generation;
    const current = () => !this.destroyed && context === this.context() && generation === this.generation;
    const period = this.selected(); const file = agreement ? this.agreementFile() : this.personalFile();
    const userId = this.session.session()?.userId; const type = this.personalType();
    if (!file || !userId || !this.canDeposit() || this.documentBusy() || this.pending() || this.saving()) return;
    if (agreement && (!period || period.agreementReceived || ['cancelled','archived','deleted'].includes(period.status))) return;
    if (!agreement && (!this.personalTypes().some(t => t.code === type) || (type === 'OTHER' && (!this.customType().trim() || this.customType().trim().length > 150)))) return;
    this.documentBusy.set(true); this.documentError.set(false); this.documentSaved.set(false);
    try {
      if (agreement && period) await this.documentApi.uploadStageAgreement(period.id, file);
      else {
        const form = new FormData();
        form.set('Title', file.name); form.set('Category', 'other'); form.set('Visibility', 'staff');
        form.set('OwnerType', 'tutor'); form.set('OwnerId', userId); form.set('DocumentType', type);
        if (type === 'OTHER') form.set('CustomDocumentType', this.customType().trim());
        form.set('File', file, file.name); await this.documentApi.upload(form);
      }
      if (!current()) return;
      this.personalFile.set(null); this.agreementFile.set(null); this.documentSaved.set(true);
      if (agreement) await this.load(); else await this.loadDocuments();
    } catch { if (current()) this.documentError.set(true); }
    finally { if (!this.destroyed && context === this.context()) this.documentBusy.set(false); }
  }
  async downloadPersonal(doc: DocumentDto): Promise<void> {
    const context = this.context(); const generation = this.generation;
    try { await this.documentApi.download(doc, () => !this.destroyed && context === this.context() && generation === this.generation); }
    catch { if (context === this.context() && generation === this.generation) this.documentError.set(true); }
  }
  private readonly api = inject(WorkplaceApiService);
  private readonly session = inject(SessionService);
  private readonly access = inject(AccessPolicyService);
  readonly canEvaluate = computed(() => this.access.isDedicatedTutor()
    ? this.access.can("internships.tutor.evaluateAssigned") : this.access.canOpenTutorWorkspace());
  private readonly context = computed(() => {
    const s = this.session.session();
    return s?.organizationId && s.userId ? s.organizationId + ":" + s.userId : "";
  });
  private destroyed = false;
  readonly rows = signal<WorkplacePeriodDto[]>([]);
  readonly selectedId = signal('');
  readonly selected = computed(() => this.rows().find(p => p.id === this.selectedId()) ?? null);
  readonly pending = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal(false);
  readonly completedHours = signal(0);
  readonly observation = signal('');
  readonly summary = signal('');
  readonly strengths = signal('');
  readonly improvementAreas = signal('');
  readonly validated = signal<'yes'|'no'|'unset'>('unset');
  private generation = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.destroyed = true; this.generation++; });
    effect(() => {
      this.context();
      const allowed = this.access.canOpenTutorWorkspace();
      untracked(() => {
        this.generation++;
        this.rows.set([]); this.choose(''); this.pending.set(false); this.saving.set(false);
        this.personalDocuments.set([]); this.documentTypes.set([]); this.personalFile.set(null); this.documentBusy.set(false); this.documentError.set(false); this.documentSaved.set(false);
        if (allowed) void this.load();
      });
    });
  }

  async load(): Promise<void> {
    if (this.saving()) return;
    const context = this.context();
    const request = ++this.generation;
    if (!context || this.destroyed) return;
    this.pending.set(true); this.error.set('');
    try {
      const periods = await this.api.getTutorPeriods();
      if (this.destroyed || request !== this.generation || this.context() !== context) return;
      this.rows.set(Array.isArray(periods) ? periods : []);
      const exists = this.rows().find(p => p.id === this.selectedId());
      this.choose(exists?.id ?? this.rows()[0]?.id ?? '');
      await this.loadDocuments();
    } catch (error) {
      if (!this.destroyed && request === this.generation && this.context() === context) {
        this.rows.set([]); this.choose('');
        this.error.set((error as { status?: number })?.status === 403 ? 'forbidden' : 'load');
      }
    } finally { if (request === this.generation) this.pending.set(false); }
  }

  choose(id: string): void {
    this.agreementFile.set(null);
    this.selectedId.set(id);
    const period = this.selected();
    this.completedHours.set(period?.completedHours ?? 0);
    this.observation.set(period?.tutorObservation ?? '');
    this.summary.set(''); this.strengths.set(''); this.improvementAreas.set('');
    this.validated.set('unset'); this.success.set(false); this.error.set('');
  }
  setHours(event: Event): void { this.completedHours.set(Number((event.target as HTMLInputElement).value)); }
  setObservation(event: Event): void { this.observation.set((event.target as HTMLTextAreaElement).value); }
  setSummary(event: Event): void { this.summary.set((event.target as HTMLTextAreaElement).value); }
  setStrengths(event: Event): void { this.strengths.set((event.target as HTMLTextAreaElement).value); }
  setImprovements(event: Event): void { this.improvementAreas.set((event.target as HTMLTextAreaElement).value); }
  setValidated(event: Event): void { this.validated.set((event.target as HTMLSelectElement).value as 'yes'|'no'|'unset'); }

  private updatePeriod(updated: WorkplacePeriodDto): void {
    this.rows.update(rows => rows.map(row => row.id === updated.id ? updated : row));
    this.success.set(true);
  }
  async saveHours(): Promise<void> {
    const period = this.selected();
    if (!period || !this.canEvaluate() || this.pending() || this.saving() || !Number.isFinite(this.completedHours()) || this.completedHours() < 0 || this.completedHours() > period.plannedHours) return;
    const context = this.context();
    const request = this.generation;
    const current = () => !this.destroyed && this.context() === context && this.generation === request;
    this.saving.set(true); this.error.set(''); this.success.set(false);
    try {
      const updated = await this.api.updateTutorHours(period.id, this.completedHours(), this.observation());
      if (current() && this.selectedId() === period.id) this.updatePeriod(updated);
    } catch { if (current()) this.error.set('save'); }
    finally { if (current()) this.saving.set(false); }
  }
  async saveActivity(activity: WorkplaceActivityDto, status: WorkplaceActivityDto['status'], comment: string): Promise<void> {
    const period = this.selected();
    if (!period || !this.canEvaluate() || this.pending() || this.saving()) return;
    const context = this.context();
    const request = this.generation;
    const current = () => !this.destroyed && this.context() === context && this.generation === request;
    this.saving.set(true); this.error.set(''); this.success.set(false);
    try {
      const updated = await this.api.updateTutorActivity(period.id, activity.id, status, comment);
      if (current() && this.selectedId() === period.id) this.updatePeriod(updated);
    } catch { if (current()) this.error.set('save'); }
    finally { if (current()) this.saving.set(false); }
  }
  async saveEvaluation(): Promise<void> {
    const period = this.selected();
    if (!period || !this.canEvaluate() || this.pending() || this.saving() || !this.summary().trim()) return;
    const context = this.context();
    const request = this.generation;
    const current = () => !this.destroyed && this.context() === context && this.generation === request;
    this.saving.set(true); this.error.set(''); this.success.set(false);
    try {
      const answer = this.validated() === 'unset' ? null : this.validated() === 'yes';
      const updated = await this.api.submitTutorEvaluation(period.id, this.summary().trim(), this.strengths(), this.improvementAreas(), answer);
      if (current() && this.selectedId() === period.id) { this.updatePeriod(updated); this.summary.set(''); this.strengths.set(''); this.improvementAreas.set(''); this.validated.set('unset'); }
    } catch { if (current()) this.error.set('save'); }
    finally { if (current()) this.saving.set(false); }
  }
}
