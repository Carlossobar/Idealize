import type { BaseCheckpointSaver } from '@langchain/langgraph';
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
