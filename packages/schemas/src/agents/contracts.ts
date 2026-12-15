import type { z } from 'zod';
import { z as zod } from 'zod';
import type { EffortLevel, ModelId } from '../cost.js';
import type { StageId } from '../stages.js';
import { NonEmptyText } from '../common.js';
import { ConsistencyFinding, OpenQuestion } from '../quality.js';

/**
 * Los agentes LLM del sistema. A1-A7 producen contenido y V1-V2 lo validan
 * antes de que llegue al gate humano: esos nueve son los que corren dentro del
 * grafo. T1, T2 y T4 quedan fuera del grafo —operan sobre el código de
 * Idealize y sobre las salidas de los demás—, pero se rutean y se contabilizan
 * igual, que es la razón de que vivan en la misma lista. C1, el copiloto, también
 * corre fuera del grafo: conversa con las personas y nunca escribe en el estado.
 */
export const AgentId = zod.enum([
  'A1_DISCOVERY',
  'A2_DATAMODEL',
  'A3_APIDESIGNER',
  'A4_UXDESIGNER',
  'A5_ARCHITECT',
  'A6_DOCWRITER',
  'A7_UNITTESTS',
  'V1_CONSISTENCY',
  'V2_BLOCKING',
  'T1_UNITTEST',
  'T2_APITEST',
  'T4_AGENTEVAL',
  'C1_COPILOT',
  'C2_TITLER',
  'S1_SOURCES',
]);

export type AgentId = z.infer<typeof AgentId>;

/**
 * Realimentación que se inyecta en el reintento de un especialista. El grafo
 * corta en dos ciclos: si al tercer intento sigue fallando, escala como
 * pregunta al usuario en vez de seguir quemando tokens.
 */
export const AgentFeedback = zod.object({
  /** Intento actual, empezando en 1. */
  attempt: zod.number().int().min(1).max(3).default(1),
  /** Hallazgos de V1 sobre el intento anterior. */
  findings: zod.array(ConsistencyFinding).default([]),
  /** Preguntas que el usuario ya respondió y el agente debe respetar. */
  answeredQuestions: zod.array(OpenQuestion).default([]),
  /** Comentarios del humano al rechazar la etapa en el gate. */
  rejectionNotes: zod.array(NonEmptyText).default([]),
});

export type AgentFeedback = z.infer<typeof AgentFeedback>;

/**
 * Contrato de un agente: qué recibe, qué devuelve y con qué modelo corre por
 * defecto. El LlmRouter puede sobrescribir el modelo desde configuración; este
 * campo es solo el valor declarado por defecto, nunca un hardcode en el nodo.
 */
export interface AgentContract<TInput extends z.ZodType, TOutput extends z.ZodType> {
  readonly id: AgentId;
  readonly kind: 'specialist' | 'validator' | 'tester' | 'assistant';
  readonly stages: readonly StageId[];
  readonly defaultModel: ModelId;
  /**
   * Esfuerzo por defecto (`output_config.effort`). Sin declarar es `high`.
   * Baja a `low` en los agentes que clasifican o transcriben lo ya aprobado:
   * la mayor parte de su salida cobrada era razonamiento, no JSON (ID-203).
   */
  readonly defaultEffort?: EffortLevel;
  /**
   * Tope de tokens de salida por defecto. Sin declarar es 16.000. Los
   * agentes que razonan mucho antes de escribir lo necesitan más alto: una
   * salida cortada no trae JSON que corregir y hace fallar la corrida (ID-203).
   */
  readonly defaultMaxTokens?: number;
  readonly description: string;
  readonly input: TInput;
  readonly output: TOutput;
}

/** Helper para declarar un contrato conservando la inferencia de tipos. */
export function defineAgent<TInput extends z.ZodType, TOutput extends z.ZodType>(
  contract: AgentContract<TInput, TOutput>,
): AgentContract<TInput, TOutput> {
  return contract;
}
