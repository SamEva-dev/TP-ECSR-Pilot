/** Product membership is independent of the pedagogical enrollment and progress. */
export type OrganizationAccessStatus = "active" | "suspended" | "revoked" | "transition" | "inactive" | "unknown";

export function organizationAccessStatus(value: unknown): OrganizationAccessStatus | undefined {
  switch (value) {
    case "active": case "suspended": case "revoked": case "transition": case "inactive": case "unknown": return value;
    default: return undefined;
  }
}

export function hasRecordedActivity(row: { completedMinutes: number; catchupMinutes: number;
  preparedTopics: number; presentedTopics: number; validatedTopics: number; reworkTopics: number;
  averageCompetencyProgress: number; attendanceExpectedMinutes: number; presentCount: number;
  lateCount: number; absentCount: number; excusedCount: number }): boolean | undefined {
  const values = [row.completedMinutes, row.catchupMinutes, row.preparedTopics, row.presentedTopics,
    row.validatedTopics, row.reworkTopics, row.averageCompetencyProgress, row.attendanceExpectedMinutes,
    row.presentCount, row.lateCount, row.absentCount, row.excusedCount];
  if (values.some(value => typeof value === "number" && Number.isFinite(value) && value > 0)) return true;
  return values.every(value => value === 0) ? false : undefined;
}
