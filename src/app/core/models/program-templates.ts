import type { ProgramModule } from './workspace.models';

export interface ProgramTemplate {
  readonly id: string;
  readonly category: string | null;
  readonly reference: string;
  readonly icon: string;
  readonly modules: readonly ProgramModule[];
}
const common: readonly ProgramModule[] = ['planning', 'attendance', 'sessions', 'documents', 'certification'];
const road: readonly ProgramModule[] = [...common, 'driving', 'skills', 'internships', 'assessments', 'statistics'];
// Recommendations only. The existing API validates the family and initializes the draft.
// No regulatory duration or unverified curriculum is supplied by these presets.
export const PROGRAM_TEMPLATES: readonly ProgramTemplate[] = [
  { id: 'ecsr', category: 'teacher', reference: 'RNCP41862 – V1', icon: 'ph-steering-wheel', modules: [...road, 'sheets', 'distanceLearning'] },
  { id: 'moto', category: 'motorcycle', reference: 'RNCP41862BC03 – V1', icon: 'ph-motorcycle', modules: [...road, 'plateau'] },
  { id: 'heavy', category: 'heavy-vehicle', reference: 'RNCP41862BC04 – V1', icon: 'ph-truck', modules: [...road, 'plateau'] },
  { id: 'dea', category: 'ambulance', reference: 'RNCP36542 – V1', icon: 'ph-ambulance', modules: [...common, 'skills', 'internships', 'assessments', 'statistics'] },
  { id: 'custom', category: 'custom', reference: 'V1', icon: 'ph-pencil-simple', modules: ['planning', 'attendance', 'sessions', 'documents'] },
];

export function templateDefaults(id: string) {
  const template = PROGRAM_TEMPLATES.find(item => item.id === id);
  return template ? { category: template.category, referenceVersion: template.reference, enabledModules: [...template.modules] } : null;
}
