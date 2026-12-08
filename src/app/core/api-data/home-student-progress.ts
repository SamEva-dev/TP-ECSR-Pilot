/** UI state for the authenticated learner's cohort reporting response. */
export type StudentProgressState = 'notSelected' | 'loading' | 'unavailable' | 'empty' | 'ready';

export function hasStudentSummary(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row['enrollmentId'] === 'string' && row['enrollmentId'].trim().length > 0;
}

/** An empty, valid map is not equivalent to a missing or invalid response. */
export function readStudentProgress(value: unknown): StudentProgressState {
  if (!hasStudentSummary(value)) return 'unavailable';
  const row = value as Record<string, unknown>;
  const skills = row['competencies'];
  if (!skills || typeof skills !== 'object' || Array.isArray(skills)) return 'unavailable';
  const entries = Object.entries(skills);
  if (entries.length === 0) return 'empty';
  const valid = entries.every(([code, score]) => code.trim().length > 0 &&
    typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100);
  const average = row['averageCompetencyProgress'];
  return valid && typeof average === 'number' && Number.isFinite(average) && average >= 0 && average <= 100
    ? 'ready' : 'unavailable';
}
