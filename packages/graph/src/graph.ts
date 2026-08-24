import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { IdealizeAnnotation, type GraphState } from './annotation.js';
import type { StageExecution } from './execution.js';
import { makeAdvanceNode, makeGateNode, makeSpecialistNode, makeValidateNode } from './nodes.js';

export interface BuildGraphOptions {
  execution: StageExecution;
  checkpointer: BaseCheckpointSaver;
  now?: () => string;
}

/** Del validador: reintentar, escalar la duda, o abrir el gate de aprobación. */
function afterValidate(state: GraphState): 'specialist' | 'gate' {
  const status = state.stages[state.meta.currentStage].status;
  // `running` acá significa que el validador pidió otro ciclo del especialista.
  return status === 'running' ? 'specialist' : 'gate';
}

/** Del gate: avanzar si se aprobó, o volver al especialista en cualquier otro caso. */
function afterGate(state: GraphState): 'advance' | 'specialist' {
  return state.stages[state.meta.currentStage].status === 'approved' ? 'advance' : 'specialist';
}

/** Del avance: seguir con la etapa nueva, o terminar. */
function afterAdvance(state: GraphState): 'specialist' | typeof END {
  return state.stages[state.meta.currentStage].status === 'approved' ? END : 'specialist';
}

/**
 * Grafo del proceso progresivo.
 *
 *   START → specialist → validate ─┬→ specialist   (reintento, máx. 2 ciclos)
 *                                  └→ gate ────────┬→ advance ─┬→ specialist
 *                                                  └→ specialist└→ END
 *
 * `gate` es el único nodo que se detiene, vía `interrupt()`. Con el
 * checkpointer de Postgres, el estado queda persistido en ese punto y la
 * corrida se reanuda con `new Command({ resume: decision })`.
 */
export function buildIdealizeGraph({ execution, checkpointer, now }: BuildGraphOptions) {
  const deps = { execution, ...(now ? { now } : {}) };

  return new StateGraph(IdealizeAnnotation)
    .addNode('specialist', makeSpecialistNode(deps))
    .addNode('validate', makeValidateNode(deps))
    .addNode('gate', makeGateNode(now ? { now } : {}))
    .addNode('advance', makeAdvanceNode(now ? { now } : {}))
    .addEdge(START, 'specialist')
    .addEdge('specialist', 'validate')
    .addConditionalEdges('validate', afterValidate, ['specialist', 'gate'])
    .addConditionalEdges('gate', afterGate, ['advance', 'specialist'])
    .addConditionalEdges('advance', afterAdvance, ['specialist', END])
    .compile({ checkpointer });
}

export type IdealizeGraph = ReturnType<typeof buildIdealizeGraph>;
