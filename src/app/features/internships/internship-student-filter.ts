import type { InternshipPeriod } from "../../core/models/internships.models";

export interface InternshipStudentFilter { cohort: string; id: string; }

export function internshipStudentChoices(periods: readonly InternshipPeriod[]) {
  return Array.from(new Map(periods.map(p => [p.studentId, { id: p.studentId, name: p.studentName }])).values())
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function selectedInternshipStudent(filter: InternshipStudentFilter, cohort: string,
  choices: readonly { id: string }[]): string {
  return filter.cohort === cohort && choices.some(s => s.id === filter.id) ? filter.id : "";
}

export function filterInternshipPeriods(periods: readonly InternshipPeriod[], studentId: string): InternshipPeriod[] {
  return periods.filter(p => !studentId || p.studentId === studentId);
}
