/** Pure scope predicates. IDs are server UUIDs, never names or catalogue keys. */
export function scopedProgramIds(level: string, offeredIds: readonly string[], selectedId: string | undefined, unlinkedIds: readonly string[] = []): Set<string> {
  const ids = new Set(offeredIds.filter(Boolean));
  if (level === "organization") for (const id of unlinkedIds) if (id) ids.add(id);
  return level === "program" || level === "cohort" ? new Set(selectedId && ids.has(selectedId) ? [selectedId] : []) : ids;
}
export function inApiScope(id: string | null | undefined, rows: readonly {apiId?: string}[]): boolean {
  return !!id && rows.some(row => row.apiId === id);
}
