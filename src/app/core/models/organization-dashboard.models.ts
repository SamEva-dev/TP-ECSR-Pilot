// Extracted from the former mock-data contract. No runtime demo data lives here.
// This file contains TypeScript contracts only and is safe in API-only mode.

export interface OrganizationKpis {
  organizationId: string;
  sites: number;
  activePrograms: number;
  students: number;
  trainers: number | null;
  activeCohorts: number;
  successRate: number | null;
  attendanceRate: number;
  completedHours: number;
}

export interface SitePerformance {
  organizationId: string;
  siteId: string;
  siteName: string;
  city: string;
  status?: "active" | "attention" | "inactive";
  students: number;
  trainers: number;
  programs: number;
  activeCohorts: number;
  attendanceRate: number;
  successRate: number | null;
  alerts: number;
}

export interface ProgramPerformance {
  organizationId: string;
  programId: string;
  programName: string;
  code: string;
  students: number;
  activeCohorts: number;
  attendanceRate: number;
  successRate: number | null;
  icon: string;
}

export interface OrganizationAlert {
  id: string;
  organizationId: string;
  level: "danger" | "warning" | "info";
  titleKey: string;
  detailKey: string;
}

export interface OrganizationActivity {
  id: string;
  organizationId: string;
  icon: string;
  titleKey: string;
  detailKey: string;
  whenKey: string;
}

/** An absent denominator or an invalid rate is not a measured zero. */
export function measuredCertificationRate(rate: unknown, decisionCount: unknown): number | null {
  return typeof decisionCount === "number" && Number.isInteger(decisionCount) && decisionCount > 0
    && typeof rate === "number" && Number.isFinite(rate) && rate >= 0 && rate <= 100
    ? rate : null;
}

/** Missing cohort data must never be treated as zero certification decisions. */
export function aggregateCertificationRate(
  cohorts: ReadonlyArray<{ certificationDecisionCount?: number | null; certificationObtained: number }>,
  expectedCohorts: number,
): number | null {
  if (cohorts.length !== expectedCohorts) return null;
  let decisions = 0;
  let obtained = 0;
  for (const cohort of cohorts) {
    const count = cohort.certificationDecisionCount;
    const successes = cohort.certificationObtained;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 ||
      !Number.isSafeInteger(successes) || successes < 0 || successes > count) return null;
    decisions += count;
    obtained += successes;
  }
  return decisions > 0 ? Math.round((obtained / decisions) * 10000) / 100 : null;
}
