import { z } from 'zod';
import { NonEmptyText, Provenance, Timestamp, UserId } from './common.js';
import { STAGE_ORDER, StageId, StageRecord } from './stages.js';
import { SourceBriefContent } from './sources.js';
import { DiscoveryOutput } from './discovery.js';
import { DataModel } from './data-model.js';
import { ApiSpec } from './api-spec.js';
import { UxSpec } from './ux-spec.js';
import { ArchitectureDecision } from './architecture.js';
import { ConsistencyFinding, OpenQuestion } from './quality.js';
import { RunCostLedger } from './cost.js';
import { GeneratedDocuments } from './documents.js';
import { UnitTestPlan } from './unit-tests.js';

/** Versión del contrato de estado. Un checkpoint viejo con otra versión no se reanuda a ciegas. */
export const SCHEMA_VERSION = '1.0.0';

/**
 * Documento que el usuario adjuntó para describir el proyecto (ID-196), ya
 * convertido a texto. Es insumo de A1, igual que `rawIdea`.
 */
export const ContextDocument = z.object({
  name: NonEmptyText,
  text: NonEmptyText,
});

export const ProjectMeta = z.object({
  projectId: z.uuid(),
  runId: z.uuid(),
  title: NonEmptyText.max(200),
  /** Idea informal tal como la escribió el usuario. Es el insumo de A1. */
  rawIdea: NonEmptyText,
  /** Documentos adjuntos al iniciar la corrida. Los que se suban después aplican a la siguiente. */
  documents: z.array(ContextDocument).default([]),
  createdBy: UserId,
  createdAt: Timestamp,
  /** Miembros con acceso. Los proyectos son privados por defecto. */
  memberIds: z.array(UserId).min(1),
  currentStage: StageId,
  /**
   * Brief de las fuentes de referencia al iniciar la corrida, si había uno.
   * A4 lee su estilo visual y A5 su arquitectura; A1 lo recibe como documento.
   */
  sourceBrief: SourceBriefContent.nullable().default(null),
});

/** Evento del historial: quién cambió qué y cuándo. */
export const StateEvent = z.object({
  at: Timestamp,
  stage: StageId,
  actor: NonEmptyText.describe('Id de agente, o el userId si fue una persona'),
  action: z.enum([
    'stage-started',
    'agent-output',
    'validation-failed',
    'validation-passed',
    'blocked',
    'human-edit',
    'human-approved',
    'human-rejected',
    'documents-generated',
  ]),
  detail: NonEmptyText,
});

/** Una sección del estado junto con su procedencia. */
function sectioned<T extends z.ZodType>(payload: T) {
  return z
    .object({
      value: payload,
      provenance: Provenance,
    })
    .nullable()
    .default(null);
}

/**
 * ProjectState — el contrato único del que dependen los nueve agentes.
 *
 * Reglas que sostienen todo lo demás:
 * - Una sección solo se llena cuando su etapa fue aprobada por un humano.
 * - Cada sección arrastra su `provenance`, que es lo que da trazabilidad.
 * - `openQuestions` con severidad `blocking` y sin respuesta impiden avanzar.
 */
export const ProjectState = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  meta: ProjectMeta,
  stages: z.record(StageId, StageRecord),

  discovery: sectioned(DiscoveryOutput),
  dataModel: sectioned(DataModel),
  apiSpec: sectioned(ApiSpec),
  uxSpec: sectioned(UxSpec),
  architecture: sectioned(ArchitectureDecision),
  unitTests: sectioned(UnitTestPlan),
  documents: sectioned(GeneratedDocuments),

  openQuestions: z.array(OpenQuestion).default([]),
  findings: z.array(ConsistencyFinding).default([]),
  costLedger: RunCostLedger,
  history: z.array(StateEvent).default([]),
});

export type ProjectState = z.infer<typeof ProjectState>;
export type ProjectMeta = z.infer<typeof ProjectMeta>;
export type ContextDocument = z.infer<typeof ContextDocument>;
export type StateEvent = z.infer<typeof StateEvent>;

/** Preguntas bloqueantes todavía sin responder. Si hay alguna, el grafo no avanza. */
export function unresolvedBlockers(state: ProjectState): OpenQuestion[] {
  return state.openQuestions.filter((q) => q.severity === 'blocking' && q.answer === null);
}

/** Construye un estado inicial válido para una idea recién ingresada. */
export function createInitialProjectState(input: {
  projectId: string;
  runId: string;
  title: string;
  rawIdea: string;
  documents?: { name: string; text: string }[];
  createdBy: string;
  memberIds?: string[];
  tokenBudget?: number;
  now?: string;
}): ProjectState {
  const now = input.now ?? new Date().toISOString();
  const stages = Object.fromEntries(
    STAGE_ORDER.map((id) => [
      id,
      { id, status: 'pending', attempts: 0, approval: null, rejectionNotes: [], updatedAt: null },
    ]),
  );

  return ProjectState.parse({
    schemaVersion: SCHEMA_VERSION,
    meta: {
      projectId: input.projectId,
      runId: input.runId,
      title: input.title,
      rawIdea: input.rawIdea,
      documents: input.documents ?? [],
      createdBy: input.createdBy,
      createdAt: now,
      memberIds: input.memberIds ?? [input.createdBy],
      currentStage: STAGE_ORDER[0],
    },
    stages,
    discovery: null,
    dataModel: null,
    apiSpec: null,
    uxSpec: null,
    architecture: null,
    unitTests: null,
    documents: null,
    openQuestions: [],
    findings: [],
    costLedger: { runId: input.runId, calls: [], tokenBudget: input.tokenBudget ?? 500_000 },
    history: [],
  });
}
