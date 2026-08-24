import { z } from 'zod';
import { Confidence, NonEmptyText, Slug } from './common.js';

/**
 * Las cinco arquitecturas base del catálogo. Se modelan con dos ejes
 * independientes (topología y despliegue) para que A5 no las trate como
 * opciones planas y mutuamente incompatibles.
 */
export const ArchitectureId = z.enum([
  'monolito-tradicional',
  'cliente-servidor-desacoplado',
  'microservicios',
  'serverless-baas',
  'contenedores-gestionados',
]);

export const Topology = z.enum(['monolitica', 'desacoplada', 'distribuida']);
export const DeploymentModel = z.enum([
  'servidor-gestionado',
  'gestionado-por-proveedor',
  'contenedores',
]);

/** Ejes puntuados con los que A5 compara candidatas. */
export const ArchitectureCriterion = z.enum([
  'escala-esperada',
  'complejidad-de-dominio',
  'cargas-asincronas',
  'madurez-operacional',
  'sensibilidad-a-costo',
  'portabilidad',
]);

/**
 * Entrada del catálogo. Vive como dato versionado en Postgres, no como texto
 * fijo en el prompt: así se puede corregir el catálogo sin tocar el agente.
 */
export const ArchitectureCatalogEntry = z.object({
  id: ArchitectureId,
  version: z.number().int().min(1),
  name: NonEmptyText,
  topology: Topology,
  deploymentModel: DeploymentModel,
  summary: NonEmptyText,
  /** Puntaje 1-5 por criterio: qué tan bien encaja esta arquitectura. */
  scores: z.record(ArchitectureCriterion, z.number().int().min(1).max(5)),
  /** Señales concretas de que esta arquitectura es la elección equivocada. */
  antipatterns: z.array(NonEmptyText).min(1),
  tradeoffs: z.array(NonEmptyText).min(1),
});

/** Decisión de A5, con la justificación y las alternativas descartadas. */
export const ArchitectureDecision = z.object({
  selectedId: ArchitectureId,
  catalogVersion: z.number().int().min(1),
  rationale: NonEmptyText.describe('Por qué gana, contra los criterios puntuados'),
  /** Puntaje que A5 asignó al proyecto en cada criterio (no el del catálogo). */
  projectScores: z.record(ArchitectureCriterion, z.number().int().min(1).max(5)),
  rejected: z
    .array(
      z.object({
        id: ArchitectureId,
        reason: NonEmptyText.describe('Motivo del descarte, citando un antipatrón o criterio'),
      }),
    )
    .min(1, 'Debe justificar el descarte de al menos una alternativa'),
  /** Componentes de despliegue concretos derivados de la decisión. */
  components: z
    .array(
      z.object({
        id: Slug,
        name: NonEmptyText,
        responsibility: NonEmptyText,
        technology: NonEmptyText,
      }),
    )
    .default([]),
  confidence: Confidence,
});

export type ArchitectureId = z.infer<typeof ArchitectureId>;
export type ArchitectureCatalogEntry = z.infer<typeof ArchitectureCatalogEntry>;
export type ArchitectureDecision = z.infer<typeof ArchitectureDecision>;
