import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { type DeaSection, type DeaStructureDocument, deaSectionProperty } from './dea-structure.models';
import { DEA_LIMITS, DEA_ORDER, type DeaRow, rowsOf, newDeaRow, patchDeaRow, rowText, rowLabel, rowNumber, rowNumbers, rowModes, setDeaLabel, sumDeaHours, validateDeaDraft, publicationDistributionIssues, isDeaComplete, expectedModuleCompetencies, hasExpectedModuleLinks, canApplyModuleLinks, applyModuleLinks } from './dea-structure-editor';

/** Structured draft editor. Parent loads and persists the actual version through the API. */
@Component({
  selector: 'app-dea-structure',
  standalone: true,
  imports: [FormsModule, TranslatePipe],
  templateUrl: './dea-structure.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeaStructureComponent {
  @Input({ required: true }) versionId = '';
  @Input() isDraft = false;
  @Input() canManage = false;
  @Input() busy = false;
  @Input() errorKey = '';
  @Input() successKey = '';
  @Input() loadState: 'idle' | 'loading' | 'empty' | 'ready' | 'error' = 'idle';
  @Output() initializeRequested = new EventEmitter<void>();
  @Output() saveRequested = new EventEmitter<DeaStructureDocument>();
  @Output() refreshRequested = new EventEmitter<void>();
  @Output() editingChange = new EventEmitter<boolean>();
  readonly sections = DEA_ORDER;
  readonly limits = DEA_LIMITS;
  readonly activeSection = signal<DeaSection>('competencies');
  readonly source = signal<DeaStructureDocument | null>(null);
  readonly draft = signal<DeaStructureDocument | null>(null);
  readonly updatedAt = signal('');
  readonly editing = computed(() => this.draft() !== null);
  readonly displayed = computed(() => this.draft() ?? this.source());
  readonly sectionRows = computed(() => rowsOf(this.displayed(), this.activeSection()));
  readonly competencies = computed(() => rowsOf(this.displayed(), 'competencies'));
  readonly blocks = computed(() => rowsOf(this.displayed(), 'blocks'));
  readonly moduleHours = computed(() => sumDeaHours(this.displayed(), 'modules'));
  readonly stageHours = computed(() => sumDeaHours(this.displayed(), 'stages'));
  readonly linkedModuleCount = computed(() => rowsOf(this.displayed(), 'modules').filter(hasExpectedModuleLinks).length);
  readonly canApplyLinks = computed(() => canApplyModuleLinks(this.draft()));
  readonly expectedModuleLinks = expectedModuleCompetencies;
  readonly complete = computed(() => isDeaComplete(this.displayed()));
  readonly publicationIssues = computed(() => publicationDistributionIssues(this.displayed()));
  readonly errors = computed(() => this.editing() ? validateDeaDraft(this.draft()) : []);
  readonly text = rowText;
  readonly label = rowLabel;
  readonly number = rowNumber;
  readonly numbers = rowNumbers;
  readonly modes = rowModes;
  @Input() set document(value: DeaStructureDocument | null) {
    this.source.set(value ? structuredClone(value) : null);
    this.draft.set(null);
  }
  @Input() set lastUpdatedAt(value: string | null) { this.updatedAt.set(value ?? ''); }
  count(section: DeaSection): number { return rowsOf(this.displayed(), section).length; }
  selectSection(section: DeaSection): void { this.activeSection.set(section); }
  private editable(): boolean { return this.isDraft && this.canManage && !this.busy && this.loadState === 'ready'; }
  startEdit(): void {
    if (!this.editable() || !this.source() || this.editing()) return;
    this.draft.set(structuredClone(this.source()!));
    this.editingChange.emit(true);
  }
  cancel(): void {
    if (this.busy) return;
    this.draft.set(null);
    this.editingChange.emit(false);
  }
  addRow(): void {
    const doc = this.draft(), section = this.activeSection();
    if (!this.editable() || !doc || this.count(section) >= DEA_LIMITS[section]) return;
    const key = deaSectionProperty(section);
    this.draft.set({ ...doc, [key]: [...doc[key], newDeaRow(section)] });
  }
  removeRow(index: number): void {
    const doc = this.draft();
    if (!this.editable() || !doc) return;
    const key = deaSectionProperty(this.activeSection());
    this.draft.set({ ...doc, [key]: doc[key].filter((_, i) => i !== index) });
  }
  patch(index: number, patch: DeaRow): void {
    const doc = this.draft();
    if (!this.editable() || !doc) return;
    this.draft.set(patchDeaRow(doc, this.activeSection(), index, patch));
  }
  setLabel(index: number, row: DeaRow, value: string): void {
    this.patch(index, this.activeSection() === 'stages' ? { label: value } : setDeaLabel(row, value));
  }
  setNumber(index: number, key: string, value: number | null): void { this.patch(index, { [key]: value }); }
  toggleReference(index: number, row: DeaRow, value: number, checked: boolean): void {
    const values = rowNumbers(row, 'competencyNumbers');
    this.patch(index, { competencyNumbers: checked ? [...new Set([...values, value])] : values.filter(n => n !== value) });
  }
  missingReferences(row: DeaRow): number[] {
    const available = this.competencies().map(c => rowNumber(c, 'number'));
    return rowNumbers(row, 'competencyNumbers').filter(n => !available.includes(n));
  }
  applyExpectedModuleLinks(): void {
    const doc = this.draft();
    if (!this.editable() || !doc || this.activeSection() !== 'modules' || !this.canApplyLinks()) return;
    this.draft.set(applyModuleLinks(doc));
  }
  setMode(index: number, row: DeaRow, modeIndex: number, value: string): void {
    this.patch(index, { modes: rowModes(row).map((m, i) => i === modeIndex ? value : m) });
  }
  addMode(index: number, row: DeaRow): void { this.patch(index, { modes: [...rowModes(row), ''] }); }
  removeMode(index: number, row: DeaRow, modeIndex: number): void { this.patch(index, { modes: rowModes(row).filter((_, i) => i !== modeIndex) }); }
  submit(): void {
    const doc = this.draft();
    if (!this.editable() || !doc || this.errors().length) return;
    // Send the whole document, including all untouched fields, through the existing PUT.
    this.saveRequested.emit(structuredClone(doc));
  }
}
