/** The publication rule compares allocated internship hours with mandatory placements only. */
export function placementHoursSummary(volumes: readonly { category: string; hours: number | null }[], placements: readonly { hours: number | null; mandatory: boolean | null }[]) {
  const valid = (hours: number | null): hours is number => hours !== null && Number.isFinite(hours) && hours >= 0;
  const allocated = volumes.filter(x => x.category === "internship").reduce((sum, x) => sum + (valid(x.hours) ? x.hours : 0), 0);
  const mandatory = placements.filter(x => x.mandatory === true).reduce((sum, x) => sum + (valid(x.hours) ? x.hours : 0), 0);
  const optional = placements.filter(x => x.mandatory === false).reduce((sum, x) => sum + (valid(x.hours) ? x.hours : 0), 0);
  const complete = placements.every(x => valid(x.hours) && typeof x.mandatory === "boolean") && volumes.filter(x => x.category === "internship").every(x => valid(x.hours));
  return { allocated, mandatory, optional, total: mandatory + optional, missing: Math.max(0, mandatory - allocated), complete };
}
