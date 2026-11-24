import type { GateRequest, RunProgress } from '@idealize/graph';
import type { OpenQuestion, RunCommand } from '@idealize/schemas';

/**
 * Cola de corridas. La API solo produce comandos; quien los consume y ejecuta
 * el grafo es el worker (ID-155), que trae el adaptador de Azure Storage Queue.
 */
export interface RunQueue {
  send(command: RunCommand): Promise<void>;
}

/** Lo que el gate de una corrida está esperando, leído del checkpointer. */
export type PendingGateReader = (runId: string) => Promise<GateRequest | null>;

/** En qué paso va la etapa en curso de una corrida en proceso. */
export type RunProgressReader = (runId: string) => Promise<RunProgress | null>;

/** Preguntas de V2 de una corrida, bloqueantes y diferibles. */
export type RunQuestionsReader = (runId: string) => Promise<OpenQuestion[]>;

export interface RunDeps {
  queue: RunQueue;
  readPendingGate: PendingGateReader;
  /** Opcional: sin él, la interfaz muestra la espera sin el paso en curso. */
  readProgress?: RunProgressReader;
  /** Opcional: sin él, la interfaz solo ve las bloqueantes del gate. */
  readQuestions?: RunQuestionsReader;
}

/**
 * Cola en memoria. Sirve para los tests y para mirar qué se habría encolado;
 * no la consume nadie, así que no reemplaza a la cola real.
 */
export class InMemoryRunQueue implements RunQueue {
  readonly sent: RunCommand[] = [];

  async send(command: RunCommand): Promise<void> {
    this.sent.push(command);
  }
}
