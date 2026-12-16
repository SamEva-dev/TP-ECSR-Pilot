import type { ProgramModule } from "./workspace.models";

export type ReferentialStatus = "active" | "draft" | "archived";
export type VolumeCategory = "classroom" | "driving" | "internship" | "assessment" | "other";

export interface ReferentialSubCompetency {
  id: string;
  code: string;
  label: string;
}

export interface ReferentialCompetency {
  id: string;
  code: string;
  label: string;
  description: string;
  subCompetencies: ReferentialSubCompetency[];
}

export interface ReferentialVolume {
  id: string;
  label: string;
  category: VolumeCategory;
  hours: number;
  mandatory: boolean;
}

export interface ReferentialStageRequirement {
  id: string;
  label: string;
  /** Null when the API exposes a period type but has no configured duration. */
  hours: number | null;
  description: string;
  mandatory: boolean | null;
}

export interface ReferentialLinkedCohort {
  id: string;
  apiId?: string;
  name: string;
  siteName: string;
  start: string;
  end: string;
  studentCount: number;
  status: string;
}

export interface ReferentialCertificationStep {
  id: string;
  label: string;
  durationMinutes: number;
  evaluator: "jury" | "trainer" | "system";
}

/** Safe UI projection returned from PedagoraPilot. Arrays are always initialized. */
export interface TrainingReferential {
  id: string;
  apiId: string;
  referentialId: string;
  programId: string;
  programApiId: string;
  /** Public program family supplied with the referential (no programs.view required). */
  familyCode: string | null;
  code: string;
  name: string;
  version: string;
  certificationCode: string | null;
  status: ReferentialStatus;
  effectiveFrom: string;
  effectiveTo: string | null;
  totalHours: number;
  enabledModules: ProgramModule[];
  competencies: ReferentialCompetency[];
  volumes: ReferentialVolume[];
  sheetCount: number;
  /** Declared metadata before enrichment with the actual topic count. */
  configuredSheetCount?: number;
  publicationBlockers?: string[];
  stageRequirements: ReferentialStageRequirement[];
  workplacePeriodTypes?: string[];
  requiredDocumentCount: number;
  certificationSchemeName: string;
  certificationSteps: ReferentialCertificationStep[];
  linkedCohorts: ReferentialLinkedCohort[];
  notes: string;
  notesKey: string | null;
}

export interface ReferentialVersionFormValue {
  programId: string;
  sourceReferentialId: string;
  /** Keep administrative metadata but seed the RNCP41862 content instead of cloning it. */
  initializeEcsr?: boolean;
  version: string;
  code: string;
  effectiveFrom: string;
  status: "draft" | "active";
}
