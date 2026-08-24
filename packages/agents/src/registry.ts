import type { AgentId, StageId } from '@idealize/schemas';
import type { ErasedSpecialist } from './specialist.js';
import { a1Discovery } from './specialists/a1-discovery.js';
import { a2DataModel } from './specialists/a2-datamodel.js';
import { a3ApiDesigner } from './specialists/a3-apidesigner.js';
import { a4UxDesigner } from './specialists/a4-uxdesigner.js';

/**
 * Especialistas implementados. A5 Architect y A6 DocWriter llegan en ID-17 e
 * ID-18, que están asignadas a la otra persona del equipo.
 */
export const SPECIALISTS = {
  A1_DISCOVERY: a1Discovery,
  A2_DATAMODEL: a2DataModel,
  A3_APIDESIGNER: a3ApiDesigner,
  A4_UXDESIGNER: a4UxDesigner,
} as const;

export type ImplementedAgentId = keyof typeof SPECIALISTS;
export type AnySpecialist = (typeof SPECIALISTS)[ImplementedAgentId];

/** Ningún especialista implementado cubre esa etapa todavía. */
export class UnimplementedStageError extends Error {
  constructor(readonly stage: StageId) {
    super(
      `Ninguna especialista implementada cubre la etapa "${stage}". ` +
        'A5 Architect (ID-17) y A6 DocWriter (ID-18) están pendientes.',
    );
    this.name = 'UnimplementedStageError';
  }
}

/**
 * Especialista responsable de una etapa, o error explícito si falta.
 *
 * Devuelve la vista con tipos borrados: la etapa se resuelve en tiempo de
 * ejecución, así que el tipo concreto no se conoce en el sitio de la llamada.
 */
export function specialistForStage(stage: StageId): ErasedSpecialist {
  const found = Object.values(SPECIALISTS).find((specialist) =>
    (specialist.stages as readonly StageId[]).includes(stage),
  );
  if (!found) throw new UnimplementedStageError(stage);
  return found as unknown as ErasedSpecialist;
}

export function isImplemented(agentId: AgentId): agentId is ImplementedAgentId {
  return agentId in SPECIALISTS;
}
