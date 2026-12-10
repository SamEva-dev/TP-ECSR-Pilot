// Aggregate the unrounded API minutes, then round only once for display.
export function sumHoursFromMinutes(minutes: readonly number[]): number {
  return Math.round(minutes.reduce((sum, value) => sum + value, 0) / 6) / 10;
}

export interface AttendanceCounts {
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
}

// Counts represent recorded attendance entries, not distinct learners or hours.
export function sumAttendanceCounts(rows: readonly AttendanceCounts[]): AttendanceCounts {
  return rows.reduce<AttendanceCounts>((total, row) => ({
    presentCount: total.presentCount + row.presentCount,
    lateCount: total.lateCount + row.lateCount,
    absentCount: total.absentCount + row.absentCount,
    excusedCount: total.excusedCount + row.excusedCount,
  }), { presentCount: 0, lateCount: 0, absentCount: 0, excusedCount: 0 });
}
