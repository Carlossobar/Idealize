import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { OpenQuestion, StageId } from '@idealize/schemas';
import type { GraphState } from './annotation.js';
import type { GateRequest, StageExecution } from './execution.js';
import { buildIdealizeGraph } from './graph.js';

/** Leer el estado no ejecuta nodos, así que esta ejecución nunca se llama. */
const SOLO_LECTURA: StageExecution = {
  runSpecialist: () => Promise.reject(new Error('Lectura del grafo: no se ejecutan agentes.')),
  validate: () => Promise.reject(new Error('Lectura del grafo: no se ejecutan validadores.')),
};

/**
 * Qué está esperando el gate de una corrida, leído del checkpointer.
 *
 * Es lo que la API muestra al humano sin tener que ejecutar el grafo: el
 * worker lo dejó detenido en `interrupt()` y el checkpointer guarda la
 * petición. Devuelve `null` si la corrida no existe o no está en un gate.
 */
export async function readPendingGate(
  checkpointer: BaseCheckpointSaver,
  runId: string,
): Promise<GateRequest | null> {
  const graph = buildIdealizeGraph({ execution: SOLO_LECTURA, checkpointer });
  const snapshot = await graph.getState({ configurable: { thread_id: runId } });

  for (const task of snapshot.tasks) {
    for (const pendiente of task.interrupts) {
      if (pendiente.value !== undefined) return pendiente.value as GateRequest;
    }
  }
  return null;
}

/** En qué paso va la etapa en curso de una corrida que se está procesando. */
export interface RunProgress {
  stage: StageId;
  /**
   * `specialist`: el especialista redacta la propuesta. `validating`: V1 y V2
   * la revisan. `between`: el grafo todavía no sale del último gate, así que
   * la etapa que viene la sabe quien conoce lo aprobado.
   */
  step: 'specialist' | 'validating' | 'between';
  /** Intento del especialista en esta etapa, empezando en 1. */
  attempt: number;
}

/**
 * Lo que la interfaz muestra mientras los agentes trabajan, sin adivinar.
 *
 * El checkpointer guarda el estado al terminar cada nodo: cuando el
 * especialista entrega, la etapa queda en `validating` mientras corren los
 * validadores; antes de eso está en `running`. Devuelve `null` si la corrida
 * todavía no tiene estado.
 */
export async function readRunProgress(
  checkpointer: BaseCheckpointSaver,
  runId: string,
): Promise<RunProgress | null> {
  const graph = buildIdealizeGraph({ execution: SOLO_LECTURA, checkpointer });
  const snapshot = await graph.getState({ configurable: { thread_id: runId } });
  const values = snapshot.values as Partial<GraphState>;
  const stage = values.meta?.currentStage;
  const record = stage ? values.stages?.[stage] : undefined;
  if (stage === undefined || record === undefined) return null;

  // `pending` es la primera etapa recién arrancada; rechazada, el especialista
  // vuelve a correr en la misma etapa.
  const especialista = ['pending', 'running', 'rejected'].includes(record.status);
  if (especialista) return { stage, step: 'specialist', attempt: record.attempts + 1 };
  if (record.status === 'validating') {
    return { stage, step: 'validating', attempt: Math.max(record.attempts, 1) };
  }
  return { stage, step: 'between', attempt: 1 };
}

/**
 * Preguntas de V2 de una corrida: las bloqueantes (con su respuesta, si ya la
 * tienen) y las diferibles con su supuesto por defecto. Se acumulan por id a
 * lo largo de la corrida, así que cubren todas las etapas que pasó.
 */
export async function readRunQuestions(
  checkpointer: BaseCheckpointSaver,
  runId: string,
): Promise<OpenQuestion[]> {
  const graph = buildIdealizeGraph({ execution: SOLO_LECTURA, checkpointer });
  const snapshot = await graph.getState({ configurable: { thread_id: runId } });
  return (snapshot.values as Partial<GraphState>).openQuestions ?? [];
}
