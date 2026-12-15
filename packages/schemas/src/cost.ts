import { z } from 'zod';
import { NonEmptyText, Timestamp } from './common.js';

/**
 * Modelos que el LlmRouter puede rutear. Lista cerrada a propósito:
 * un typo en un id de modelo debe fallar al validar la configuración, no en
 * medio de una corrida.
 */
export const ModelId = z.enum([
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
  'claude-opus-5',
  'claude-sonnet-5',
  'claude-haiku-4-5',
  'claude-opus-4-8',
  'claude-sonnet-4-6',
  'gemini-3.8-flash',
]);

/** Nivel de esfuerzo (`output_config.effort`) por llamada. */
export const EffortLevel = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);

/**
 * Uso de tokens de una llamada. Los cuatro contadores se separan porque tienen
 * precios distintos: escribir caché cuesta ~1.25x el input y leerla ~0.1x.
 */
export const TokenUsage = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheCreationInputTokens: z.number().int().min(0).default(0),
  cacheReadInputTokens: z.number().int().min(0).default(0),
});

/** Registro de una llamada al LLM, con su costo ya calculado en USD. */
export const LlmCallRecord = z.object({
  callId: z.uuid(),
  runId: z.uuid(),
  /** Agente que originó la llamada, p. ej. `A2_DATAMODEL`. */
  agentId: NonEmptyText,
  model: ModelId,
  effort: EffortLevel,
  usage: TokenUsage,
  costUsd: z.number().min(0),
  latencyMs: z.number().int().min(0),
  at: Timestamp,
  /** `stop_reason` devuelto por la API; `refusal` merece alerta. */
  stopReason: NonEmptyText.nullable().default(null),
  /** Intento dentro del ciclo especialista→validador (empieza en 1). */
  attempt: z.number().int().min(1).default(1),
});

/**
 * Libro de costos de una corrida. Es lo que satisface el DoD de ID-11:
 * "una corrida emite un desglose de costo por agente".
 */
export const RunCostLedger = z.object({
  runId: z.uuid(),
  calls: z.array(LlmCallRecord).default([]),
  totalCostUsd: z.number().min(0).default(0),
  totalTokens: z.number().int().min(0).default(0),
  /** Tope duro de tokens por corrida. Al superarlo el router rechaza llamadas. */
  tokenBudget: z.number().int().min(1),
  budgetExceeded: z.boolean().default(false),
});

export type ModelId = z.infer<typeof ModelId>;
export type EffortLevel = z.infer<typeof EffortLevel>;
export type TokenUsage = z.infer<typeof TokenUsage>;
export type LlmCallRecord = z.infer<typeof LlmCallRecord>;
export type RunCostLedger = z.infer<typeof RunCostLedger>;
