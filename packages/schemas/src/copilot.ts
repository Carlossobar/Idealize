import { z } from 'zod';
import { NonEmptyText, Timestamp } from './common.js';
import { StageId } from './stages.js';
import { SourceBriefContent } from './sources.js';

/**
 * Sugerencia del copiloto. Nunca se aplica sola: `changeRequest` es la nota
 * lista para devolver la etapa al agente, y es una persona la que decide
 * mandarla. Así el copiloto no se salta el gate humano.
 */
export const CopilotSuggestion = z.object({
  kind: z.enum(['cambio', 'riesgo', 'pregunta']),
  title: NonEmptyText.max(120),
  detail: NonEmptyText,
  changeRequest: NonEmptyText.nullable(),
});

/** Salida estructurada del modelo para una pregunta. */
export const CopilotReply = z.object({
  answer: NonEmptyText,
  /** Solo cuando aporta: una respuesta sin sugerencia es lo normal. */
  suggestion: CopilotSuggestion.nullable(),
  followUps: z.array(NonEmptyText).max(3).default([]),
});

/** Mensaje del historial de un proyecto, tal como lo guarda y devuelve la API. */
export const CopilotMessage = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  role: z.enum(['user', 'assistant']),
  /** Etapa que la persona estaba mirando al preguntar. */
  stage: StageId.nullable(),
  content: NonEmptyText,
  suggestion: CopilotSuggestion.nullable(),
  followUps: z.array(z.string()),
  /** Quién preguntó. Null en las respuestas del copiloto. */
  authorId: z.uuid().nullable(),
  createdAt: Timestamp,
});

/** Cuerpo de `POST /proyectos/:id/copiloto`. */
export const CopilotAsk = z.object({
  message: z.string().trim().min(1).max(4000),
  stage: StageId.nullable().default(null),
});

/** Turno previo de la conversación, para dar continuidad a la respuesta. */
export const CopilotTurn = z.object({
  role: z.enum(['user', 'assistant']),
  content: NonEmptyText,
});

/**
 * Lo que el copiloto sabe del proyecto al responder. Los artefactos van como
 * `unknown`: el copiloto los lee, no los valida, y una sección que cambie de
 * forma no debe romper la conversación.
 */
export const CopilotInput = z.object({
  project: z.object({ title: NonEmptyText, rawIdea: NonEmptyText }),
  documentNames: z.array(z.string()).default([]),
  /** Secciones aprobadas, por nombre de sección (`discovery`, `dataModel`, …). */
  approved: z.record(z.string(), z.unknown()).default({}),
  stage: StageId.nullable(),
  /** Propuesta del agente que espera revisión en el gate, si la hay. */
  candidate: z.unknown().nullable().default(null),
  history: z.array(CopilotTurn).default([]),
  /**
   * Fuentes numeradas del proyecto y su brief. El copiloto cita `[n]` cuando
   * una respuesta se apoya en ellas, igual que el brief.
   */
  sources: z
    .array(z.object({ n: z.number().int().min(1), name: NonEmptyText, url: z.string().nullable() }))
    .default([]),
  sourceBrief: SourceBriefContent.nullable().default(null),
  question: NonEmptyText,
});

export type CopilotSuggestion = z.infer<typeof CopilotSuggestion>;
export type CopilotReply = z.infer<typeof CopilotReply>;
export type CopilotMessage = z.infer<typeof CopilotMessage>;
export type CopilotAsk = z.infer<typeof CopilotAsk>;
export type CopilotTurn = z.infer<typeof CopilotTurn>;
export type CopilotInput = z.infer<typeof CopilotInput>;
