import { z } from 'zod';
import { NonEmptyText, Slug, StateRef, Timestamp, UserId } from './common.js';
import { StageId } from './stages.js';

/**
 * Pregunta abierta detectada por V2. La distinción bloqueante/diferible es el
 * corazón del criterio de evaluación del curso: una pregunta bloqueante detiene
 * el avance, una diferible se anota y sigue.
 */
export const OpenQuestion = z.object({
  id: Slug,
  stage: StageId,
  question: NonEmptyText,
  /**
   * `blocking`: sin esta respuesta las etapas siguientes serían incoherentes o
   * el agente tendría que inventar una decisión crítica.
   * `deferrable`: se puede seguir con un supuesto explícito y revisarlo después.
   */
  severity: z.enum(['blocking', 'deferrable']),
  rationale: NonEmptyText.describe('Por qué bloquea, o por qué se puede diferir'),
  /** Opciones sugeridas para que el usuario elija en vez de redactar. */
  suggestedAnswers: z.array(NonEmptyText).default([]),
  /** Supuesto que se aplicaría si el usuario no responde. Solo para diferibles. */
  fallbackAssumption: NonEmptyText.nullable().default(null),
  answer: NonEmptyText.nullable().default(null),
  answeredBy: UserId.nullable().default(null),
  answeredAt: Timestamp.nullable().default(null),
});

/** Contradicción entre etapas detectada por V1. */
export const ConsistencyFinding = z.object({
  id: Slug,
  /** `deterministic` si salió de recorrer el grafo; `semantic` si lo halló el LLM. */
  detectedBy: z.enum(['deterministic', 'semantic']),
  code: NonEmptyText.describe('Código estable de la regla, p. ej. ENDPOINT_SIN_ENTIDAD'),
  message: NonEmptyText,
  severity: z.enum(['error', 'warning']),
  /**
   * Los extremos de la contradicción. Un hallazgo entre etapas cita los dos
   * lados; uno de esquema o de postcheck puede no tener ninguno que citar,
   * porque el artefacto ni siquiera llegó a existir con un id válido.
   */
  refs: z.array(StateRef).default([]),
  suggestedFix: NonEmptyText.nullable().default(null),
});

/** Veredicto de un validador sobre la salida de un especialista. */
export const ValidationVerdict = z.object({
  passed: z.boolean(),
  findings: z.array(ConsistencyFinding).default([]),
  openQuestions: z.array(OpenQuestion).default([]),
});

export type OpenQuestion = z.infer<typeof OpenQuestion>;
export type ConsistencyFinding = z.infer<typeof ConsistencyFinding>;
export type ValidationVerdict = z.infer<typeof ValidationVerdict>;
