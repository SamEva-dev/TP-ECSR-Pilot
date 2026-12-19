import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";
import { LearningApiService } from "../../core/learning/learning-api.service";
import type { DocumentaryFamily, DocumentaryFilters, DocumentaryGroup, DocumentaryTopicRow } from "../../core/models/documentary-classification.models";
import { buildDocumentaryMap, defaultDocumentaryFilters, documentaryDistribution, documentaryGroups } from "./documentary-topic-filters";

@Component({
  selector: "app-documentary-topic-map",
  imports: [TranslatePipe],
  templateUrl: "./documentary-topic-map.component.html",
  styleUrl: "./documentary-topic-map.component.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentaryTopicMapComponent {
  private readonly learning = inject(LearningApiService);
  private readonly translate = inject(TranslateService);
  readonly rows = input.required<readonly DocumentaryTopicRow[]>();
  readonly matchingIds = input.required<ReadonlySet<string>>();
  readonly filters = input.required<DocumentaryFilters>();
  readonly filtersChange = output<DocumentaryFilters>();
  readonly openTopics = input(false);
  readonly topicOpened = output<string>();
  private readonly palette = signal<readonly DocumentaryGroup[]>([]);
  readonly paletteLoading = signal(false);
  readonly paletteError = signal(false);
  readonly expanded = signal(true);
  readonly selectedId = signal<string | null>(null);
  readonly selected = computed(() => this.rows().find(row => row.id === this.selectedId()) ?? null);
  readonly groups = computed(() => documentaryGroups(this.rows(), this.palette()));
  readonly allSections = computed(() => buildDocumentaryMap(this.rows()));
  readonly sections = computed(() => buildDocumentaryMap(this.rows(), this.filters().family));
  readonly distribution = computed(() => documentaryDistribution(this.rows(), this.groups()));
  readonly priorities = computed(() => [...new Set(this.groups().map(group => group.revisionPriority))].sort((a, b) => a - b));
  readonly expectedCount = computed(() => this.rows().find(row => row.documentaryClassification)?.documentaryClassification?.expectedThemeCount ?? null);
  readonly chartLabel = computed(() => this.distribution().groups.map(({group,count}) => `${this.translate.instant(group.labelKey)} : ${count}`).join("; "));
  readonly matchedCount = computed(() => this.rows().filter(row => this.matchingIds().has(row.id)).length);

  constructor() { void this.loadPalette(); }

  async loadPalette(): Promise<void> {
    if (this.paletteLoading()) return;
    this.paletteLoading.set(true);
    this.paletteError.set(false);
    try {
      const groups = await firstValueFrom(this.learning.getDocumentaryGroups());
      // Do not fabricate metadata when the API is unavailable or deployed at an older version.
      if (!Array.isArray(groups) || groups.length !== 5) throw new Error("Documentary palette unavailable");
      this.palette.set(groups);
    } catch { this.paletteError.set(true); }
    finally { this.paletteLoading.set(false); }
  }

  familyLabel(family: DocumentaryFamily | null): string {
    return family ? (this.translate.locale() === "en" ? family.labelEn : family.labelFr) : this.translate.instant("documentary.unclassifiedFamily");
  }

  groupLabel(row: DocumentaryTopicRow): string {
    return this.translate.instant(row.documentaryClassification?.group.labelKey ?? "documentary.unclassified");
  }

  tooltip(row: DocumentaryTopicRow): string {
    const group = row.documentaryClassification?.group;
    const parts = [row.number ? `#${row.number} — ${row.title}` : row.title, this.groupLabel(row)];
    if (group) parts.push(`${this.translate.instant("documentary.estimatedCoverage")}: ${group.minCoverage}–${group.maxCoverage} %`, this.translate.instant("documentary.priorityOption", { priority: group.revisionPriority }));
    if (row.progressLabelKey) parts.push(`${this.translate.instant("documentary.progress")}: ${this.translate.instant(row.progressLabelKey)}`);
    if (this.isDimmed(row)) parts.push(this.translate.instant("documentary.outsideFilter"));
    return parts.join(" · ");
  }

  isDimmed(row: DocumentaryTopicRow): boolean { return !this.matchingIds().has(row.id); }

  patchFilters(patch: Partial<DocumentaryFilters>): void { this.filtersChange.emit({ ...this.filters(), ...patch }); }
  toggleGroup(group: string): void { this.patchFilters({ group: this.filters().group === group ? "all" : group }); }
  setFamily(event: Event): void { this.patchFilters({ family: (event.target as HTMLSelectElement).value }); }
  setGroup(event: Event): void { this.patchFilters({ group: (event.target as HTMLSelectElement).value }); }
  setPriority(event: Event): void { const value = (event.target as HTMLSelectElement).value; this.patchFilters({ priority: value === "all" ? null : Number(value) }); }
  setSort(event: Event): void { this.patchFilters({ sort: (event.target as HTMLSelectElement).value === "priority" ? "priority" : "number" }); }
  resetFilters(): void { this.filtersChange.emit(defaultDocumentaryFilters()); }
  selectTile(row: DocumentaryTopicRow): void {
    if (this.openTopics()) {
      this.selectedId.set(row.id);
      this.topicOpened.emit(row.id);
      return;
    }
    this.selectedId.set(this.selectedId() === row.id ? null : row.id);
  }
}
