import { INTERRUPT, isInterrupted } from '@langchain/langgraph';

export { createInitialProjectState } from '@idealize/schemas';
export { INTERRUPT, isInterrupted };

/**
 * Extrae la petición de un gate. `Interrupt.value` es opcional en LangGraph,
 * así que en vez de aserciones se comprueba y se falla con un mensaje que
 * dice qué salió mal.
 */
export function gateRequest<T>(values: unknown): T {
  if (!isInterrupted<T>(values)) {
    throw new Error('Se esperaba que el grafo se detuviera en un gate');
  }
  const first = values[INTERRUPT][0];
  if (first?.value === undefined) {
    throw new Error('La interrupción no trae ninguna petición de gate');
  }
  return first.value;
}
