import type { LearnerPerformanceHistory } from "../../core/training-delivery/session-execution-api.service";

export function filterPerformanceHistory(rows: readonly LearnerPerformanceHistory[], query: string, kind: string, state: string, sort: string): LearnerPerformanceHistory[] {
  const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const search = normalize(query.trim());
  const duration = (row: LearnerPerformanceHistory) => row.performance.endedAtUtc
    ? Math.max(0, Date.parse(row.performance.endedAtUtc) - Date.parse(row.performance.startedAtUtc)) : -1;
  const recent = (a: LearnerPerformanceHistory,b: LearnerPerformanceHistory) =>
    Date.parse(b.performance.startedAtUtc) - Date.parse(a.performance.startedAtUtc) || a.performance.id.localeCompare(b.performance.id);
  return rows.filter(({session, performance:p}) => {
    if (kind && p.kind !== kind) return false;
    if (state === "stopped" && !p.endedAtUtc || state === "running" && p.endedAtUtc) return false;
    return !search || normalize([session.title,p.theme,p.topicTitle,p.startedByName,p.endedByName,...p.competencies.map(c=>c.code+" "+c.title)].filter(Boolean).join(" ")).includes(search);
  }).sort((a,b) => sort === "oldest" ? -recent(a,b) : sort === "duration" ? duration(b)-duration(a) || recent(a,b) : recent(a,b));
}
