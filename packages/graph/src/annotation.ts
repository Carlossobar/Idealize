import { Annotation } from '@langchain/langgraph';
import type {
  ConsistencyFinding,
  OpenQuestion,
  ProjectMeta,
  ProjectState,
  RunCostLedger,
  StageId,
  StageRecord,
  StateEvent,
} from '@idealize/schemas';

/** Fusiona preguntas por id: las nuevas reemplazan a las viejas con la misma clave. */
function mergeQuestions(current: OpenQuestion[], incoming: OpenQuestion[]): OpenQuestion[] {
  const byId = new Map(current.map((q) => [q.id, q]));
  for (const question of incoming) byId.set(question.id, question);
  return [...byId.values()];
}

/**
 * Estado del grafo. Refleja campo por campo a `ProjectState`, más un canal
 * transitorio `candidate` con la salida del especialista que todavía no pasó el
 * gate humano. Que el candidato viva en el estado (y no en una variable) es lo
 * que permite reanudar la corrida después de reiniciar el proceso.
 */
export const IdealizeAnnotation = Annotation.Root({
  schemaVersion: Annotation<ProjectState['schemaVersion']>,
  meta: Annotation<ProjectMeta>,
  stages: Annotation<Record<StageId, StageRecord>>,

  discovery: Annotation<ProjectState['discovery']>,
  dataModel: Annotation<ProjectState['dataModel']>,
  apiSpec: Annotation<ProjectState['apiSpec']>,
  uxSpec: Annotation<ProjectState['uxSpec']>,
  architecture: Annotation<ProjectState['architecture']>,
  unitTests: Annotation<ProjectState['unitTests']>,
  documents: Annotation<ProjectState['documents']>,

  openQuestions: Annotation<OpenQuestion[]>({
    reducer: mergeQuestions,
    default: () => [],
  }),
  findings: Annotation<ConsistencyFinding[]>({
    reducer: (_current, incoming) => incoming,
    default: () => [],
  }),
  costLedger: Annotation<RunCostLedger>,
  history: Annotation<StateEvent[]>({
    reducer: (current, incoming) => [...current, ...incoming],
    default: () => [],
  }),

  /** Salida del especialista pendiente de aprobación. `null` entre etapas. */
  candidate: Annotation<unknown>({
    reducer: (_current, incoming) => incoming,
    default: () => null,
  }),
});

export type GraphState = typeof IdealizeAnnotation.State;
export type GraphUpdate = typeof IdealizeAnnotation.Update;

/** Proyecta el estado del grafo al `ProjectState` que consumen los agentes. */
export function toProjectState(state: GraphState): ProjectState {
  return {
    schemaVersion: state.schemaVersion,
    meta: state.meta,
    stages: state.stages,
    discovery: state.discovery,
    dataModel: state.dataModel,
    apiSpec: state.apiSpec,
    uxSpec: state.uxSpec,
    architecture: state.architecture,
    // Ausente en las corridas guardadas antes de la etapa 8.
    unitTests: state.unitTests ?? null,
    documents: state.documents,
    openQuestions: state.openQuestions,
    findings: state.findings,
    costLedger: state.costLedger,
    history: state.history,
  };
}
