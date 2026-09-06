import { z } from 'zod';
import { NonEmptyText, Slug } from '../common.js';
import { STAGE_ORDER } from '../stages.js';
import { defineAgent } from './contracts.js';

/**
 * Los agentes de prueba operan sobre el código de Idealize, no sobre una etapa
 * del proceso, pero el contrato exige declarar etapas: se declaran todas
 * porque lo que revisan —las reglas deterministas, las transiciones del grafo,
 * los esquemas— sostiene el recorrido completo.
 */
const TODAS_LAS_ETAPAS = STAGE_ORDER;

/** Un archivo de test propuesto por T1. */
export const GeneratedTest = z.object({
  /**
   * Ruta relativa al paquete. T1 no tiene permiso de escritura sobre `src/`:
   * una ruta fuera de `test/` se rechaza antes de tocar el disco.
   */
  fileName: z
    .string()
    .min(1)
    .regex(/^test\/[A-Za-z0-9._/-]+\.test\.ts$/, 'Debe ser un archivo dentro de test/'),
  source: NonEmptyText.describe('Contenido completo del archivo, listo para escribir'),
  /** Qué comportamiento cubre cada caso. Sirve para revisar sin leer el código. */
  covers: z.array(NonEmptyText).min(1),
  /**
   * Mutantes que estos tests deberían matar, por id del catálogo. Es la
   * promesa que el verificador comprueba antes de aceptar el archivo.
   */
  killsMutants: z.array(Slug).default([]),
  rationale: NonEmptyText.describe('Por qué estos casos y no otros'),
});

export const T1Input = z.object({
  /** Módulo bajo prueba: ruta y fuente completa. */
  target: z.object({ path: NonEmptyText, source: NonEmptyText }),
  /** Tests que ya existen, para no duplicarlos. */
  existingTests: z.array(z.object({ path: NonEmptyText, source: NonEmptyText })).default([]),
  /** Mutantes vigentes sobre ese módulo, con su descripción. */
  mutants: z
    .array(z.object({ id: Slug, description: NonEmptyText, hint: NonEmptyText }))
    .default([]),
});

export const T1Output = z.object({
  files: z.array(GeneratedTest).min(1),
  /** Lo que el agente decidió no cubrir, y por qué. */
  notCovered: z.array(NonEmptyText).default([]),
});

export const T1_UnitTest = defineAgent({
  id: 'T1_UNITTEST',
  kind: 'tester',
  stages: TODAS_LAS_ETAPAS,
  defaultModel: 'claude-sonnet-5',
  description:
    'Genera tests unitarios de Vitest sobre la lógica de negocio de Idealize. Solo escribe bajo test/, y sus tests se aceptan únicamente si matan los mutantes que prometen matar.',
  input: T1Input,
  output: T1Output,
});

/** Puntaje de un criterio de la rúbrica, de 1 a 5. */
export const CriterionScore = z.object({
  criterionId: Slug,
  score: z.number().int().min(1).max(5),
  /** Qué de la salida concreta justifica ese puntaje. Sin esto no es auditable. */
  justification: NonEmptyText,
  /** Fragmento de la salida evaluada que sostiene el puntaje. */
  evidence: NonEmptyText.nullable().default(null),
});

export const T4Input = z.object({
  /** Agente evaluado, p. ej. `A2_DATAMODEL`. */
  evaluatedAgentId: NonEmptyText,
  /** Caso del golden set sobre el que se evalúa. */
  caseId: Slug,
  /** Idea original, para juzgar si la salida responde a lo que se pidió. */
  rawIdea: NonEmptyText,
  /** Contexto aprobado que el agente recibió. */
  context: z.unknown(),
  /** Salida a evaluar. */
  output: z.unknown(),
  rubric: z
    .array(
      z.object({
        id: Slug,
        name: NonEmptyText,
        weight: z.number().min(0).max(1),
        description: NonEmptyText,
        /** Qué distingue un 5 de un 1 en este criterio. */
        anchors: z.object({ low: NonEmptyText, high: NonEmptyText }),
      }),
    )
    .min(1),
});

export const T4Output = z.object({
  scores: z.array(CriterionScore).min(1),
  /** Promedio ponderado, de 1 a 5. Lo recalcula el runner: acá es del juez. */
  overall: z.number().min(1).max(5),
  /** Lo peor que encontró, en una frase. Es lo que se lee cuando el CI falla. */
  headline: NonEmptyText,
});

export const T4_AgentEval = defineAgent({
  id: 'T4_AGENTEVAL',
  kind: 'tester',
  stages: TODAS_LAS_ETAPAS,
  // El juez tiene que ser al menos tan capaz como lo que juzga.
  defaultModel: 'claude-opus-5',
  description:
    'Juez LLM que puntúa las salidas de los agentes contra una rúbrica por agente, sobre el golden set.',
  input: T4Input,
  output: T4Output,
});

export type GeneratedTest = z.infer<typeof GeneratedTest>;
export type T1Input = z.infer<typeof T1Input>;
export type T1Output = z.infer<typeof T1Output>;
export type CriterionScore = z.infer<typeof CriterionScore>;
export type T4Input = z.infer<typeof T4Input>;
export type T4Output = z.infer<typeof T4Output>;
