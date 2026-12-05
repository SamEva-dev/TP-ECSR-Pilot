import type { ProgramModule } from "./workspace.models";

export type ProgramCatalogStatus = "active" | "draft" | "inactive";
export type ProgramCatalogCategory = string;

export interface ProgramCatalogItem {
  id: string;
  apiId: string;
  code: string;
  name: string;
  familyCode: string;
  category: ProgramCatalogCategory;
  icon: string;
  description: string;
  referenceVersion: string;
  durationHours: number;
  enabledModules: ProgramModule[];
  siteIds: string[];
  canViewWithoutOffering: boolean;
  status: ProgramCatalogStatus;
  students: number;
  trainers: number;
  activeCohorts: number;
  successRate: number;
  responsibleTrainerAuthGateUserId: string;
  responsibleTrainerDisplayName: string;
  responsibleTrainerActive: boolean;
}

export interface ProgramFormValue {
  code: string;
  name: string;
  category: ProgramCatalogCategory;
  description: string;
  referenceVersion: string;
  durationHours: number;
  status: ProgramCatalogStatus;
  enabledModules: ProgramModule[];
  responsibleTrainerAuthGateUserId: string;
  responsibleTrainerDisplayName: string;
}
