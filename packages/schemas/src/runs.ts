import { z } from 'zod';
import { NonEmptyText, Timestamp, UserId } from './common.js';

/**
 * Estado de una corrida del grafo, tal como lo ve la plataforma.
 *
 * - `queued`: la API la encoló y ningún worker la tomó todavía.
 * - `running`: un worker está ejecutando nodos.
 * - `waiting`: el grafo se detuvo en un gate y espera una decisión humana.
 * - `completed` / `failed`: terminó, bien o mal.
 *
 * El detalle de qué espera el gate no vive acá sino en el checkpointer del
 * grafo, que es la fuente de verdad del estado del proyecto.
 */
export const RunStatus = z.enum(['queued', 'running', 'waiting', 'completed', 'failed']);

/** Estados en los que una corrida sigue viva. Solo puede haber una por proyecto. */
export const ACTIVE_RUN_STATUSES = ['queued', 'running', 'waiting'] as const;

export const RunSummary = z.object({
  /** También es el `thread_id` del checkpointer. */
  id: z.uuid(),
  projectId: z.uuid(),
  status: RunStatus,
  startedBy: UserId,
  createdAt: Timestamp,
  updatedAt: Timestamp,
});

/**
 * Decisión humana con la que se reanuda un gate. Tiene que coincidir con lo que
 * el gate pidió: respuestas si pidió responder bloqueantes, aprobación o
 * rechazo si pidió revisar la etapa.
 */
export const GateDecision = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('answers'),
    by: UserId,
    /** Respuesta por id de pregunta. */
    answers: z.record(z.string(), NonEmptyText),
  }),
  z.object({
    type: z.literal('approve'),
    by: UserId,
    comment: NonEmptyText.optional(),
    /** Edición manual del contenido. */
    edited: z.unknown().optional(),
  }),
  z.object({
    type: z.literal('reject'),
    by: UserId,
    notes: z.array(NonEmptyText).min(1),
  }),
]);

/**
 * Mensaje de la cola de corridas. La API lo produce y el worker (ID-155) lo
 * consume: `start` arranca el grafo desde el estado inicial del proyecto,
 * `resume` lo reanuda con `new Command({ resume: decision })` y `continue`
 * sigue desde el último paso guardado, sin decisión humana de por medio: es
 * el paso siguiente de una corrida que se procesa de a un paso por ejecución,
 * o una corrida detenida que alguien reanudó.
 */
export const ContinueRunCommand = z.object({
  type: z.literal('continue'),
  runId: z.uuid(),
  projectId: z.uuid(),
});

export const RunCommand = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), runId: z.uuid(), projectId: z.uuid() }),
  ContinueRunCommand,
  z.object({
    type: z.literal('resume'),
    runId: z.uuid(),
    projectId: z.uuid(),
    decision: GateDecision,
  }),
]);

export type RunStatus = z.infer<typeof RunStatus>;
export type RunSummary = z.infer<typeof RunSummary>;
export type GateDecision = z.infer<typeof GateDecision>;
export type RunCommand = z.infer<typeof RunCommand>;
export type ContinueRunCommand = z.infer<typeof ContinueRunCommand>;
