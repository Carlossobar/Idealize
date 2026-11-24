import { z } from 'zod';
import { NonEmptyText, Timestamp, UserId } from './common.js';

/**
 * Las nueve etapas del proceso progresivo, en el orden en que el grafo las
 * recorre. El orden es parte del contrato: `STAGE_ORDER` es la única fuente
 * de verdad sobre qué etapa sigue a cuál.
 */
export const StageId = z.enum([
  'problem-definition',
  'target-users',
  'mvp-scope',
  'data-model',
  'api-design',
  'frontend-design',
  'architecture',
  'unit-tests',
  'final-review',
]);

export const STAGE_ORDER = [
  'problem-definition',
  'target-users',
  'mvp-scope',
  'data-model',
  'api-design',
  'frontend-design',
  'architecture',
  'unit-tests',
  'final-review',
] as const satisfies readonly z.infer<typeof StageId>[];

/**
 * Estado de una etapa.
 * - `pending`: aún no se llega a ella.
 * - `running`: el agente especialista está trabajando.
 * - `validating`: V1/V2 están revisando la salida del especialista.
 * - `blocked`: V2 encontró preguntas bloqueantes sin responder.
 * - `awaiting-approval`: el grafo se detuvo en el gate humano (`interrupt()`).
 * - `approved`: un humano aprobó; la etapa queda vinculante para las siguientes.
 * - `rejected`: un humano la devolvió con comentarios; se reintenta.
 */
export const StageStatus = z.enum([
  'pending',
  'running',
  'validating',
  'blocked',
  'awaiting-approval',
  'approved',
  'rejected',
]);

/** Registro de la aprobación humana de una etapa (trazabilidad del gate). */
export const StageApproval = z.object({
  approvedBy: UserId,
  approvedAt: Timestamp,
  comment: NonEmptyText.nullable().default(null),
});

export const StageRecord = z.object({
  id: StageId,
  status: StageStatus.default('pending'),
  /** Ciclos especialista→validador consumidos. El grafo corta en 2. */
  attempts: z.number().int().min(0).max(10).default(0),
  approval: StageApproval.nullable().default(null),
  /** Comentarios del humano al rechazar; se reinyectan al agente. */
  rejectionNotes: z.array(NonEmptyText).default([]),
  updatedAt: Timestamp.nullable().default(null),
});

export type StageId = z.infer<typeof StageId>;
export type StageStatus = z.infer<typeof StageStatus>;
export type StageRecord = z.infer<typeof StageRecord>;

/** Etapa siguiente según `STAGE_ORDER`, o `null` si es la última. */
export function nextStage(current: StageId): StageId | null {
  const index = STAGE_ORDER.indexOf(current);
  if (index === -1) throw new Error(`Etapa desconocida: ${current}`);
  return STAGE_ORDER[index + 1] ?? null;
}

/** Etapas que preceden a `current`, cuyo contenido ya es vinculante. */
export function precedingStages(current: StageId): StageId[] {
  const index = STAGE_ORDER.indexOf(current);
  if (index === -1) throw new Error(`Etapa desconocida: ${current}`);
  return STAGE_ORDER.slice(0, index);
}
