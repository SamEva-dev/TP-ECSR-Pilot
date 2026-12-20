import type { CohortLearnerDashboard, LearnerTrainingVolume } from '../../core/reporting/reporting.models';

export const activityCategories = ['classroom', 'distance', 'driving', 'evaluation', 'internship', 'presentation', 'catchup', 'sensitization', 'event'] as const;
export const performanceKinds = ['presentation', 'practice', 'driving'] as const;

const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function detailedVolume(summary: CohortLearnerDashboard | null): LearnerTrainingVolume | null {
  const volume = summary?.trainingVolume;
  if (!summary || !volume || !Array.isArray(volume.activities) || !Array.isArray(volume.individualPerformances)) return null;
  const rows = volume.activities;
  if (rows.length !== activityCategories.length ||
      activityCategories.some(category => rows.filter(row => row?.category === category).length !== 1) ||
      rows.some(row => !integer(row.expectedMinutes) || !integer(row.presentMinutes) || !integer(row.catchupMinutes))) return null;
  const sum = (field: 'expectedMinutes' | 'presentMinutes' | 'catchupMinutes') =>
    rows.reduce((total, row) => total + row[field], 0);
  if (sum('expectedMinutes') !== summary.attendanceExpectedMinutes ||
      sum('presentMinutes') !== summary.attendancePresentMinutes ||
      sum('catchupMinutes') !== summary.catchupMinutes) return null;
  const workplace = volume.workplaceCompletedMinutes;
  if (workplace !== null && (!integer(workplace) || workplace === 0)) return null;
  const driving = rows.find(row => row.category === 'driving')!.presentMinutes;
  const internshipAttendance = rows.find(row => row.category === 'internship')!.presentMinutes;
  const internship = workplace ?? internshipAttendance;
  const other = sum('presentMinutes') - driving - internshipAttendance;
  if (driving !== summary.drivingMinutes || internship !== summary.internshipMinutes || other !== summary.classroomMinutes ||
      other + driving + internship !== summary.completedMinutes) return null;
  const performances = volume.individualPerformances;
  if (performances.some(row => !row || !performanceKinds.some(kind => kind === row.kind) ||
      !integer(row.count) || row.count === 0 || !integer(row.durationSeconds)) ||
      new Set(performances.map(row => row.kind)).size !== performances.length) return null;
  return volume;
}

/**
 * A performance is a different measurement from attendance by session type.
 * An oral presentation during a classroom lesson is still visible on the
 * presentation row, without increasing the attendance minutes of either row.
 */
export function activityPerformanceSeconds(volume: LearnerTrainingVolume, category: string): number | null {
  if (category !== 'presentation' && category !== 'driving') return null;
  return volume.individualPerformances.find(row => row.kind === category)?.durationSeconds ?? 0;
}

export function secondsLabel(value: unknown): string {
  if (!integer(value)) return '—';
  return `${Math.floor(value / 3600)} h ${String(Math.floor(value / 60) % 60).padStart(2, '0')} min ${String(value % 60).padStart(2, '0')} s`;
}

export function remainingMinutes(summary: CohortLearnerDashboard | null): number | null {
  if (!summary || !integer(summary.plannedMinutes) || !integer(summary.completedMinutes)) return null;
  return Math.max(0, summary.plannedMinutes - summary.completedMinutes);
}
