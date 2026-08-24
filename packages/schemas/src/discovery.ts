import { z } from 'zod';
import { Confidence, NonEmptyText, Priority, Slug, StateRef } from './common.js';

/** Etapa 1: qué problema resuelve el producto y por qué importa. */
export const ProblemDefinition = z.object({
  statement: NonEmptyText.max(600).describe('El problema en una a tres frases'),
  context: NonEmptyText.describe('Situación actual y por qué duele hoy'),
  /** Cómo se resuelve hoy sin este producto. Ancla el alcance del MVP. */
  currentWorkarounds: z.array(NonEmptyText).default([]),
  successMetrics: z
    .array(
      z.object({
        id: Slug,
        metric: NonEmptyText,
        target: NonEmptyText.describe('Umbral concreto, no "mejorar"'),
      }),
    )
    .min(1, 'Sin métrica de éxito no se puede evaluar el MVP'),
  outOfScope: z.array(NonEmptyText).default([]),
});

/** Etapa 2: para quién se construye. */
export const UserPersona = z.object({
  id: Slug,
  name: NonEmptyText,
  /** Rol en el sistema. A4 lo usa para la visibilidad por rol de cada pantalla. */
  role: Slug,
  goals: z.array(NonEmptyText).min(1),
  painPoints: z.array(NonEmptyText).default([]),
  technicalProficiency: z.enum(['baja', 'media', 'alta']),
});

export const TargetUsers = z.object({
  personas: z.array(UserPersona).min(1, 'Se requiere al menos una persona objetivo'),
  primaryPersonaId: Slug.describe('El recorrido principal se diseña para esta persona'),
});

/** Requisito funcional o no funcional, trazable desde el resto de las etapas. */
export const Requirement = z.object({
  id: Slug,
  kind: z.enum(['funcional', 'no-funcional']),
  statement: NonEmptyText,
  priority: Priority,
  /** Persona que lo necesita. Vacío significa transversal. */
  personaIds: z.array(Slug).default([]),
  acceptanceCriteria: z.array(NonEmptyText).min(1),
});

/** Regla de negocio: invariante que el sistema debe hacer cumplir. */
export const BusinessRule = z.object({
  id: Slug,
  statement: NonEmptyText,
  /** Dónde se hace cumplir. `backend` es obligatorio para reglas de autorización. */
  enforcedAt: z.enum(['backend', 'base-de-datos', 'ambos']),
  relatedRefs: z.array(StateRef).default([]),
});

export const EdgeCase = z.object({
  id: Slug,
  scenario: NonEmptyText,
  expectedBehavior: NonEmptyText,
  severity: z.enum(['baja', 'media', 'alta']),
});

/** Paso del recorrido principal, de extremo a extremo. */
export const JourneyStep = z.object({
  order: z.number().int().min(1),
  actorPersonaId: Slug,
  action: NonEmptyText,
  systemResponse: NonEmptyText,
});

export const MvpScope = z.object({
  /** Recorrido principal: el camino feliz que el MVP debe soportar completo. */
  primaryJourney: z.array(JourneyStep).min(1),
  includedCapabilities: z.array(NonEmptyText).min(1),
  deferredCapabilities: z.array(NonEmptyText).default([]),
  /** Supuestos que el MVP da por ciertos. V2 los revisa por si son bloqueantes. */
  assumptions: z.array(NonEmptyText).default([]),
});

/** Salida completa de A1 Discovery: cubre las tres primeras etapas. */
export const DiscoveryOutput = z.object({
  problem: ProblemDefinition,
  targetUsers: TargetUsers,
  mvpScope: MvpScope,
  requirements: z.array(Requirement).min(1),
  businessRules: z.array(BusinessRule).default([]),
  edgeCases: z.array(EdgeCase).default([]),
  confidence: Confidence,
});

export type DiscoveryOutput = z.infer<typeof DiscoveryOutput>;
export type Requirement = z.infer<typeof Requirement>;
export type UserPersona = z.infer<typeof UserPersona>;
