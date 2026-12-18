/** Reporting values are not estimates; invalid or missing fields stay unknown. */
export function nonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function minuteLabel(value: unknown): string {
  const minutes = nonNegative(value);
  if (minutes === null || !Number.isInteger(minutes)) return '—';
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

export function countLabel(value: unknown): string {
  const count = nonNegative(value);
  return count !== null && Number.isInteger(count) ? String(count) : '—';
}

export function percentLabel(value: unknown): string {
  const percent = nonNegative(value);
  return percent !== null && percent <= 100 ? `${percent} %` : '—';
}

export function attendanceLabel(expected: unknown, rate: unknown): string {
  const minutes = nonNegative(expected);
  return minutes !== null && minutes > 0 ? percentLabel(rate) : '—';
}
