import { AGENT_CONTRACTS, type AgentId, type ProjectState, type StageId } from '@idealize/schemas';

/** Sección de `ProjectState` que cada etapa llena. */
export const SECTION_FOR_STAGE = {
  'problem-definition': 'discovery',
  'target-users': 'discovery',
  'mvp-scope': 'discovery',
  'data-model': 'dataModel',
  'api-design': 'apiSpec',
  'frontend-design': 'uxSpec',
  architecture: 'architecture',
  'unit-tests': 'unitTests',
  'final-review': 'documents',
} as const satisfies Record<StageId, SectionKey>;

export type SectionKey =
  'discovery' | 'dataModel' | 'apiSpec' | 'uxSpec' | 'architecture' | 'unitTests' | 'documents';

export type Section = NonNullable<ProjectState['discovery']>;

/**
 * Especialista responsable de una etapa, derivado de los contratos. A1 cubre
 * las tres primeras etapas con una sola salida, así que el grafo lo ejecuta una
 * vez y las dos etapas siguientes van directo a su gate.
 */
export function specialistForStage(stage: StageId): AgentId {
  const contract = Object.values(AGENT_CONTRACTS).find(
    (candidate) => candidate.kind === 'specialist' && candidate.stages.includes(stage),
  );
  if (!contract) throw new Error(`Ninguna especialista declara la etapa ${stage}`);
  return contract.id;
}

/**
 * La sección de la etapa ya fue producida por su especialista en esta corrida,
 * así que no hace falta volver a llamarlo: basta con abrir el gate.
 */
export function sectionAlreadyProduced(
  state: Pick<ProjectState, SectionKey>,
  stage: StageId,
): boolean {
  const section = state[SECTION_FOR_STAGE[stage]];
  // `== null` y no `=== null`: en una corrida guardada antes de que existiera
  // la sección, el canal ni siquiera está y llega `undefined`.
  return section != null && section.provenance.producedBy === specialistForStage(stage);
}

/**
 * La etapa reutiliza la sección tal como quedó aprobada, sin llamar a su
 * especialista ni a los validadores. Deja de hacerlo en cuanto una persona la
 * rechaza: sus notas solo sirven si el especialista vuelve a correr.
 */
export function reusesApprovedSection(
  state: Pick<ProjectState, SectionKey | 'stages'>,
  stage: StageId,
): boolean {
  return (
    sectionAlreadyProduced(state, stage) && (state.stages[stage]?.rejectionNotes.length ?? 0) === 0
  );
}
