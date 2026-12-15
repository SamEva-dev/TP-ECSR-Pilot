import type {
  DocumentaryClassifiedTopic,
  DocumentaryFamily,
  DocumentaryFilters,
  DocumentaryGroup,
  DocumentaryTopicRow,
} from "../../core/models/documentary-classification.models";

export function defaultDocumentaryFilters(): DocumentaryFilters {
  return { family: "all", group: "all", priority: null, sort: "number" };
}

export function matchesDocumentaryFilters(topic: DocumentaryClassifiedTopic, filters: DocumentaryFilters): boolean {
  const metadata = topic.documentaryClassification;
  return (filters.family === "all" || (metadata?.family.code ?? "unclassified") === filters.family) &&
    (filters.group === "all" || (metadata?.group.code ?? "unclassified") === filters.group) &&
    (filters.priority === null || metadata?.group.revisionPriority === filters.priority);
}

function numberOrder(value: DocumentaryClassifiedTopic): number {
  return typeof value.number === "number" && Number.isFinite(value.number) && value.number > 0
    ? value.number : Number.POSITIVE_INFINITY;
}

function compareNumbers(a: DocumentaryClassifiedTopic, b: DocumentaryClassifiedTopic): number {
  const left = numberOrder(a), right = numberOrder(b);
  return left === right ? 0 : left < right ? -1 : 1;
}

/** Filter actual API rows and sort a copy. Priority 1 is the highest; unclassified rows come last. */
export function filterAndSortDocumentaryTopics<T extends DocumentaryClassifiedTopic>(rows: readonly T[], filters: DocumentaryFilters): T[] {
  return rows.filter(row => matchesDocumentaryFilters(row, filters)).sort((a, b) => {
    if (filters.sort === "priority") {
      const p1 = a.documentaryClassification?.group.revisionPriority ?? Number.POSITIVE_INFINITY;
      const p2 = b.documentaryClassification?.group.revisionPriority ?? Number.POSITIVE_INFINITY;
      if (p1 !== p2) return p1 < p2 ? -1 : 1;
    }
    return compareNumbers(a, b);
  });
}

export interface DocumentaryMapSection<T extends DocumentaryTopicRow = DocumentaryTopicRow> {
  code: string;
  family: DocumentaryFamily | null;
  rows: T[];
}

/** The global map is always numeric within each family. Never filter its slots by group, priority or progress. */
export function buildDocumentaryMap<T extends DocumentaryTopicRow>(rows: readonly T[], familyFilter = "all"): DocumentaryMapSection<T>[] {
  const sections = new Map<string, DocumentaryMapSection<T>>();
  for (const row of rows) {
    const family = row.documentaryClassification?.family ?? null;
    const code = family?.code ?? "unclassified";
    if (familyFilter !== "all" && code !== familyFilter) continue;
    if (!sections.has(code)) sections.set(code, { code, family, rows: [] });
    sections.get(code)!.rows.push(row);
  }
  return Array.from(sections.values())
    .sort((a, b) => (a.family?.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.family?.sortOrder ?? Number.MAX_SAFE_INTEGER) || a.code.localeCompare(b.code))
    .map(section => ({ ...section, rows: section.rows.sort((a, b) => compareNumbers(a, b) || a.id.localeCompare(b.id)) }));
}

/** Include all five groups even when one has zero topics; no hard-coded mapping or palette in Angular. */
export function documentaryGroups(rows: readonly DocumentaryClassifiedTopic[], palette: readonly DocumentaryGroup[]): DocumentaryGroup[] {
  const groups = new Map(palette.map(group => [group.code, group]));
  for (const row of rows) {
    const group = row.documentaryClassification?.group;
    if (group) groups.set(group.code, group);
  }
  return [...groups.values()].sort((a, b) => b.revisionPriority - a.revisionPriority);
}

export function documentaryDistribution(rows: readonly DocumentaryClassifiedTopic[], groups: readonly DocumentaryGroup[]) {
  const counts = new Map<string, number>();
  let classified = 0;
  for (const row of rows) {
    const group = row.documentaryClassification?.group;
    if (!group) continue;
    counts.set(group.code, (counts.get(group.code) ?? 0) + 1);
    classified++;
  }
  return {
    classified,
    unclassified: rows.length - classified,
    groups: groups.map(group => {
      const count = counts.get(group.code) ?? 0;
      return { group, count, share: classified ? count * 100 / classified : 0 };
    }),
  };
}

/** Presentation state is separate from the documentary group and its background color. */
export function sheetProgressIcon(status: string): string {
  switch (status) {
    case "validated": return "ph-check-circle";
    case "rework": return "ph-arrow-counter-clockwise";
    case "presented": return "ph-chalkboard-teacher";
    case "ready": return "ph-check-square";
    case "in_progress": return "ph-clock";
    default: return "ph-circle-dashed";
  }
}
