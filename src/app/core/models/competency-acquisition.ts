/** Exact catalog codes only; never infer CCPs from titles or legacy C1/C2 codes. */
export function ccpLabel(code: string): string | null {
  const match = /^(?:RNCP41862|RNCP35329)BC(01|02)$/i.exec(code.trim());
  return match ? 'CCP' + Number(match[1]) : null;
}

export function acquisitionCounts(criteria: readonly {level: string}[]) {
  const counts = { acquired: 0, in_progress: 0, rework: 0, not_assessed: 0 };
  for (const criterion of criteria) {
    switch (criterion.level) {
      case 'acquired': counts.acquired++; break;
      case 'in_progress': counts.in_progress++; break;
      case 'rework': counts.rework++; break;
      default: counts.not_assessed++;
    }
  }
  return { ...counts, total: criteria.length };
}

/** Matches ReportingReadRepository: all criteria, including unassessed; midpoint-to-even at 2 decimals. */
export function acquisitionProgress(criteria: readonly {level: string}[]): number | null {
  const counts = acquisitionCounts(criteria);
  if (!counts.total) return null;
  const numerator = (counts.acquired * 100 + counts.in_progress * 60 + counts.rework * 25) * 100;
  const quotient = Math.floor(numerator / counts.total);
  const remainder = numerator % counts.total;
  return (quotient + (2 * remainder > counts.total || (2 * remainder === counts.total && quotient % 2 !== 0) ? 1 : 0)) / 100;
}

export function validAcquisitionProgress(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}
