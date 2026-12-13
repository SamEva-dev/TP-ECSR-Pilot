export type DetailTab = "overview" | "identity" | "modules" | "skills" | "hours" | "stages" | "library" | "dea" | "certification";
export function detailTabsFor(dea: boolean): readonly DetailTab[] {
  return dea ? ["overview", "identity", "modules", "dea", "certification"] :
    ["overview", "identity", "modules", "skills", "hours", "stages", "library", "certification"];
}
const targets: Readonly<Record<string, DetailTab>> = {
  REFERENTIAL_PUBLICATION_MODULES_REQUIRED: "modules",
  REFERENTIAL_PUBLICATION_BLOCKS_INCOMPLETE: "skills",
  REFERENTIAL_PUBLICATION_IDENTITY_REQUIRED: "identity",
  REFERENTIAL_PUBLICATION_HOURS_INCOMPLETE: "hours",
  REFERENTIAL_PUBLICATION_STAGES_REQUIRED: "stages",
  REFERENTIAL_PUBLICATION_STAGE_HOURS_INCOMPLETE: "stages",
  REFERENTIAL_PUBLICATION_RESOURCES_REQUIRED: "library",
  REFERENTIAL_PUBLICATION_SCHEME_REQUIRED: "certification",
  DEA_REFERENTIAL_STRUCTURE_INCOMPLETE: "dea",
};
export function publicationBlockerTab(code: string, dea: boolean): DetailTab | null {
  const target = Object.hasOwn(targets, code) ? targets[code] : undefined;
  return target && detailTabsFor(dea).includes(target) ? target : null;
}
