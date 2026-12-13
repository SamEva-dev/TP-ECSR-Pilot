import type { ProgramModule } from "../models/workspace.models";
export function contextModuleVisible(module: ProgramModule | undefined, program: readonly string[] | null, cohortVersion: readonly string[] | null, hasCohort: boolean): boolean {
  if (!module) return true;
  if (hasCohort) return cohortVersion === null || cohortVersion.includes(module);
  return program === null || program.includes(module);
}
