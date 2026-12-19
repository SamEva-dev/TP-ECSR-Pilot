/** Mutually exclusive states; reporting's "prepared" includes work already started. */
export function topicFollowup(rows: readonly {status: string}[]) {
  const counts = {not_started: 0, in_progress: 0, ready: 0, presented: 0, validated: 0, rework: 0};
  for (const row of rows) {
    switch (row.status) {
      case 'not_started': counts.not_started++; break;
      case 'in_progress': counts.in_progress++; break;
      case 'ready': counts.ready++; break;
      case 'presented': counts.presented++; break;
      case 'validated': counts.validated++; break;
      case 'rework': counts.rework++; break;
      default: return null;
    }
  }
  const total = rows.length;
  const started = total - counts.not_started;
  return { counts, total, started, presented: counts.presented + counts.validated + counts.rework,
    validated: counts.validated, rework: counts.rework,
    startedRate: total ? Math.round(started * 10000 / total) / 100 : null,
    validatedRate: total ? Math.round(counts.validated * 10000 / total) / 100 : null };
}

export function validTopicRows(rows: unknown): boolean {
  if (!Array.isArray(rows)) return false;
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.topicId !== 'string' || !row.topicId.trim() || ids.has(row.topicId) ||
      !['not_started','in_progress','ready','presented','validated','rework'].includes(row.status)) return false;
    ids.add(row.topicId);
  }
  return true;
}

/** Never silently pick the first of several topics sharing a number. */
export function resolveTopic<T extends {topicId: string; number: number}>(rows: readonly T[], id: string | undefined, number?: number): T | undefined {
  if (id) return rows.find(row => row.topicId === id);
  const matches = rows.filter(row => row.number === number);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Evaluation is narrower than managing the referential catalogue. */
export function canEvaluateLearnerTopic(role: string | null | undefined, permissions: readonly string[]): boolean {
  if (role === "stagiaire") return false;
  const has = (code: string) => permissions.some(p => p.toLowerCase() === code || p.toLowerCase() === "pedagora." + code);
  return has("sheets.manage") || (has("sheets.view") && has("skills.evaluate"));
}

/** Dialog scope is tied to the exact confirmed enrollment/context, not to the
 * loading indicator (background refresh is allowed without closing the dialog). */
export function sheetDrawerInScope(openedScope: string, currentScope: string): boolean {
  return !!openedScope && openedScope === currentScope;
}

/** A row-specific target must never silently become another topic. */
export function drawerTopicId<T extends {topicId: string}>(rows: readonly T[], requested: string, current: string): string {
  return requested || (current && rows.some(row => row.topicId === current) ? current : (rows[0]?.topicId ?? ""));
}

/** In a dossier, the API receipt must match both the confirmed enrollment and
 * its cohort. A different learner in the same cohort is never a fallback. */
export function matchesSheetDossierEnrollment(
  row: {enrollmentId: string; cohortId: string},
  locked: {enrollmentId: string; cohortId: string} | null,
): boolean {
  return !locked?.enrollmentId || (!!locked.cohortId &&
    row.enrollmentId === locked.enrollmentId && row.cohortId === locked.cohortId);
}
