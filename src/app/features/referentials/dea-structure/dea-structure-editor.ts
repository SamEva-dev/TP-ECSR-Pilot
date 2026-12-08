import { DEA_SECTIONS, deaSectionProperty, type DeaSection, type DeaStructureDocument } from './dea-structure.models';

// The existing DEA document is authoritative. No curriculum or learner data is generated here.
export type DeaRow = Record<string, unknown>;
export const DEA_LIMITS: Readonly<Record<DeaSection, number>> = {
  blocks: 5, competencies: 11, modules: 10, stages: 3, assessments: 5,
};
export const DEA_ORDER: readonly DeaSection[] = ['competencies', 'blocks', 'modules', 'stages', 'assessments'];
export const asRow = (value: unknown): DeaRow => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as DeaRow : {};
export const rowText = (row: DeaRow, key: string): string => typeof row[key] === 'string' ? row[key] as string : '';
export const rowLabel = (row: DeaRow): string => ['label', 'title', 'name'].map(k => rowText(row, k)).find(v => v.trim()) ?? '';
export const rowNumber = (row: DeaRow, key: string): number | null => typeof row[key] === 'number' && Number.isSafeInteger(row[key]) ? row[key] as number : null;
export const rowNumbers = (row: DeaRow, key: string): number[] => Array.isArray(row[key]) ? (row[key] as unknown[]).filter((x): x is number => typeof x === 'number' && Number.isSafeInteger(x)) : [];
export const rowModes = (row: DeaRow): string[] => Array.isArray(row['modes']) ? (row['modes'] as unknown[]).filter((x): x is string => typeof x === 'string') : [];
export function isDeaDocumentShape(value: unknown): value is DeaStructureDocument {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && DEA_SECTIONS.every(s => Array.isArray((value as Record<string, unknown>)[deaSectionProperty(s)]));
}
export const rowsOf = (doc: DeaStructureDocument | null, section: DeaSection): DeaRow[] => {
  const rows = doc?.[deaSectionProperty(section)];
  return Array.isArray(rows) ? rows.map(asRow) : [];
};
export function newDeaRow(section: DeaSection): DeaRow {
  switch (section) {
    case 'competencies': return { code: '', label: '', number: null, kind: 'Professional' };
    case 'blocks': return { code: '', label: '', competencyNumbers: [] };
    case 'modules': return { code: '', label: '', number: null, hours: null, competencyNumbers: [] };
    case 'stages': return { label: '', hours: null };
    case 'assessments': return { block: '', modes: [''] };
  }
}
// Preserve all other properties (including fields added by future API versions).
// Never silently rewrite a block/competency reference: the editor shows invalid references
// and lets the author repair the affected rows in the same unsaved document.
export function patchDeaRow(doc: DeaStructureDocument, section: DeaSection, index: number, patch: DeaRow): DeaStructureDocument {
  const key = deaSectionProperty(section);
  return { ...doc, [key]: doc[key].map((row, i) => i === index ? { ...asRow(row), ...patch } : row) };
}
export function setDeaLabel(row: DeaRow, value: string): DeaRow {
  // Retain an existing label/title/name convention instead of dropping legacy fields.
  const key = ['label', 'title', 'name'].find(k => typeof row[k] === 'string') ?? 'label';
  return { [key]: value };
}
export const sumDeaHours = (doc: DeaStructureDocument | null, section: 'modules' | 'stages'): number =>
  rowsOf(doc, section).reduce((sum, row) => sum + (rowNumber(row, 'hours') ?? 0), 0);
const norm = (value: string): string => value.trim().toUpperCase();
const positive = (n: number | null, max: number): n is number => n !== null && n > 0 && n <= max;

// DEA-DATA-001 / RNCP36542: module 8 covers two competencies.
// Number-based links are local to this referential version, not database IDs.
export const expectedModuleCompetencies = (n: number | null): readonly number[] =>
  n === null || !Number.isInteger(n) || n < 1 || n > 10 ? [] : n === 8 ? [8, 9] : [n > 8 ? n + 1 : n];
export function hasExpectedModuleLinks(row: DeaRow): boolean {
  const expected = expectedModuleCompetencies(rowNumber(row, 'number'));
  const raw = row['competencyNumbers'];
  return expected.length > 0 && Array.isArray(raw) && raw.length === expected.length
    && expected.every(n => raw.includes(n));
}
export function canApplyModuleLinks(doc: DeaStructureDocument | null): boolean {
  const modules = rowsOf(doc, 'modules'), competencies = rowsOf(doc, 'competencies');
  const nums = competencies.map(r => rowNumber(r, 'number'));
  const mnums = modules.map(r => rowNumber(r, 'number'));
  return modules.length === 10 && competencies.length === 11
    && Array.from({length: 11}, (_, i) => i + 1).every(n => nums.includes(n))
    && Array.from({length: 10}, (_, i) => i + 1).every(n => mnums.includes(n));
}
export function applyModuleLinks(doc: DeaStructureDocument): DeaStructureDocument {
  if (!canApplyModuleLinks(doc)) return doc;
  return { ...doc, modules: rowsOf(doc, 'modules').map(row => ({ ...row,
    competencyNumbers: [...expectedModuleCompetencies(rowNumber(row, 'number'))] })) };
}
/** Draft validation mirrors the API's shape, counts, links and volume constraints. */
export function validateDeaDraft(doc: DeaStructureDocument | null): string[] {
  const errors = new Set<string>();
  const invalid = () => errors.add('qa41b4.errors.invalidStructure');
  if (!doc) { invalid(); return [...errors]; }
  for (const section of DEA_SECTIONS) {
    const raw = doc[deaSectionProperty(section)];
    if (!Array.isArray(raw) || raw.length > DEA_LIMITS[section] || raw.some(r => r === null || typeof r !== 'object' || Array.isArray(r))) invalid();
  }
  const blocks = rowsOf(doc, 'blocks'), competencies = rowsOf(doc, 'competencies');
  const modules = rowsOf(doc, 'modules'), stages = rowsOf(doc, 'stages'), assessments = rowsOf(doc, 'assessments');
  for (const rows of [blocks, competencies, modules]) {
    const codes = rows.map(r => norm(rowText(r, 'code')));
    if (codes.some(c => !c) || new Set(codes).size !== codes.length) invalid();
  }
  for (const rows of [blocks, competencies, modules, stages]) {
    if (rows.some(r => !rowLabel(r).trim())) errors.add('deaEditor.errors.labelRequired');
  }
  // Stage labels are required by the existing API; legacy title/name alone is not sufficient.
  if (stages.some(r => !rowText(r, 'label').trim())) invalid();
  const numbers = competencies.map(r => rowNumber(r, 'number'));
  if (numbers.some(n => !positive(n, 11)) || new Set(numbers).size !== numbers.length || competencies.some(r => norm(rowText(r, 'kind')) !== 'PROFESSIONAL')) invalid();
  const assigned = new Set<number>();
  for (const block of blocks) {
    if (!Array.isArray(block['competencyNumbers'])) { invalid(); continue; }
    for (const n of block['competencyNumbers']) {
      if (typeof n !== 'number' || !numbers.includes(n)) errors.add('qa41b4.errors.invalidCompetencyReference');
      else if (assigned.has(n)) invalid();
      else assigned.add(n);
    }
  }
  if (blocks.length === 5 && competencies.length === 11 && assigned.size !== 11) invalid();
  const blockCodes = new Set(blocks.map(r => rowText(r, 'code').toUpperCase()));
  const assessed = new Set<string>();
  for (const row of assessments) {
    const block = rowText(row, 'block').toUpperCase();
    const modes = row['modes'];
    if (!block || !blockCodes.has(block) || assessed.has(block) || !Array.isArray(modes) || !modes.length || modes.some(m => typeof m !== 'string' || !m.trim())) invalid();
    assessed.add(block);
  }
  // Legacy drafts may omit the property. Present references must be well formed.
  for (const module of modules) {
    if (!Object.prototype.hasOwnProperty.call(module, 'competencyNumbers')) continue;
    const refs = module['competencyNumbers'];
    if (!Array.isArray(refs)) { invalid(); continue; }
    if (new Set(refs).size !== refs.length) invalid();
    if (refs.some(n => typeof n !== 'number' || !numbers.includes(n))) errors.add('qa41b4.errors.invalidCompetencyReference');
  }
  const moduleNumbers = modules.map(r => rowNumber(r, 'number'));
  if (moduleNumbers.some(n => !positive(n, 10)) || new Set(moduleNumbers).size !== moduleNumbers.length) invalid();
  if (modules.some(r => !positive(rowNumber(r, 'hours'), 553))) errors.add('qa41b4.errors.moduleHoursRequired');
  if (stages.some(r => !positive(rowNumber(r, 'hours'), 245))) errors.add('qa41b4.errors.invalidHours');
  const mh = sumDeaHours(doc, 'modules'), sh = sumDeaHours(doc, 'stages');
  if (doc['totalHours'] !== 801 || doc['instituteHours'] !== 556 || doc['internshipHours'] !== 245 || doc['pedagogicalFollowupHours'] !== 3 || mh > 553 || sh > 245 || (modules.length === 10 && mh !== 553)) errors.add('qa41b4.errors.invalidHours');
  return [...errors];
}
// Full training curriculum: arrêté du 11 avril 2022, annexes II and III.
const EXPECTED_MODULE_HOURS = [70, 70, 35, 105, 105, 7, 21, 35, 35, 70] as const;
const EXPECTED_BLOCKS: readonly (readonly number[])[] = [[1, 2, 3], [4, 5], [6, 7], [8, 9], [10, 11]];
function matchesNumbers(raw: unknown, expected: readonly number[]): boolean {
  return Array.isArray(raw) && raw.length === expected.length && expected.every(n => raw.includes(n));
}
/** Publication-only diagnostics; do not prevent progressive draft saves. */
export function publicationDistributionIssues(doc: DeaStructureDocument | null): string[] {
  if (!doc) return [];
  const issues: string[] = [];
  const modules = rowsOf(doc, 'modules'), stages = rowsOf(doc, 'stages'), blocks = rowsOf(doc, 'blocks');
  if (modules.length === DEA_LIMITS.modules && !modules.every(m => {
    const n = rowNumber(m, 'number');
    return n !== null && n >= 1 && n <= 10 && rowNumber(m, 'hours') === EXPECTED_MODULE_HOURS[n - 1];
  })) issues.push('deaEditor.publicationModuleHours');
  if (stages.length === DEA_LIMITS.stages) {
    const hours = stages.map(s => rowNumber(s, 'hours')).sort((a, b) => (a ?? 0) - (b ?? 0));
    if (hours[0] !== 70 || hours[1] !== 70 || hours[2] !== 105) issues.push('deaEditor.publicationStageHours');
  }
  if (blocks.length === DEA_LIMITS.blocks && !EXPECTED_BLOCKS.every(expected =>
    blocks.filter(b => matchesNumbers(b['competencyNumbers'], expected)).length === 1))
    issues.push('deaEditor.publicationBlockLinks');
  return issues;
}
export function isDeaComplete(doc: DeaStructureDocument | null): boolean {
  return !!doc && validateDeaDraft(doc).length === 0 && DEA_SECTIONS.every(s => rowsOf(doc, s).length === DEA_LIMITS[s]) && sumDeaHours(doc, 'modules') === 553 && sumDeaHours(doc, 'stages') === 245 && rowsOf(doc, 'modules').every(hasExpectedModuleLinks) && publicationDistributionIssues(doc).length === 0;
}
