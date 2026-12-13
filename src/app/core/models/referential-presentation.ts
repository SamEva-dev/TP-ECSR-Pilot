import type { ReferentialStageRequirement, TrainingReferential } from "./referentials.models";
import type { ProgramCatalogItem } from "./programs.models";
import type { ProgramModule } from "./workspace.models";

/** Presentation metadata for the known road templates only. Never infer from free-text titles. */
export function usesRoadBlocks(familyCode: string | null | undefined, certificationCode: string | null | undefined): boolean {
  const family = familyCode?.trim().toUpperCase();
  const code = certificationCode?.trim().toUpperCase();
  return (family === "ROAD_EDUCATION" && code === "RNCP41862") ||
    (family === "MOTORCYCLE" && (code === "RNCP41862" || code === "RNCP41862BC03")) ||
    (family === "HEAVY_VEHICLE" && (code === "RNCP41862" || code === "RNCP41862BC04"));
}

/** An unconfigured or partial total is unknown, not zero. */
export function knownPlacementHours(stages: readonly ReferentialStageRequirement[]): number | null {
  if (!stages.length || stages.some(stage => stage.hours === null || !Number.isFinite(stage.hours) || stage.hours < 0)) return null;
  return stages.reduce((total, stage) => total + (stage.hours ?? 0), 0);
}

export interface DraftModuleDifference {
  programOnly: ProgramModule[];
  versionOnly: ProgramModule[];
}

/** Compare only the same program UUID, and only a draft. Published versions are snapshots. */
export function draftModuleDifference(version: TrainingReferential | null, program: ProgramCatalogItem | null): DraftModuleDifference | null {
  if (!version || !program || version.status !== "draft" || !version.programApiId || program.apiId !== version.programApiId) return null;
  const index = (items: readonly ProgramModule[]) => new Map(items.map(item => [item.toLowerCase(), item]));
  const programModules = index(program.enabledModules);
  const versionModules = index(version.enabledModules);
  const programOnly = [...programModules].filter(([key]) => !versionModules.has(key)).map(([, value]) => value);
  const versionOnly = [...versionModules].filter(([key]) => !programModules.has(key)).map(([, value]) => value);
  return programOnly.length || versionOnly.length ? { programOnly, versionOnly } : null;
}
