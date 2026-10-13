import { randomUUID } from 'node:crypto';
import type { StageDecision, StageId } from '@idealize/schemas';
import type { Pool, PoolClient } from 'pg';
import { recordAudit } from './audit.js';
import { inTransaction } from './pool.js';

interface ApprovalRow {
  id: string;
  project_id: string;
  run_id: string;
  stage: StageId;
  decision: 'approved' | 'rejected';
  decided_by: string;
  decided_at: Date;
  comment: string | null;
  rejection_notes: string[];
}

const aDecision = (fila: ApprovalRow): StageDecision => ({
  id: fila.id,
  projectId: fila.project_id,
  runId: fila.run_id,
  stage: fila.stage,
  decision: fila.decision,
  decidedBy: fila.decided_by,
  decidedAt: fila.decided_at.toISOString(),
  comment: fila.comment,
  rejectionNotes: fila.rejection_notes,
});

const CAMPOS = `id, project_id, run_id, stage, decision, decided_by, decided_at,
                comment, rejection_notes`;

export interface RecordDecisionInput {
  projectId: string;
  runId: string;
  stage: StageId;
  decision: 'approved' | 'rejected';
  decidedBy: string;
  comment?: string | null;
  rejectionNotes?: string[];
}

/**
 * Registra la decisión de un gate humano.
 *
 * Se acumula, no se actualiza: rechazar una etapa y aprobarla después son dos
 * hechos, y el segundo no borra el primero. El historial de rechazos es lo que
 * explica por qué una especificación quedó como quedó.
 */
export async function recordStageDecision(
  pool: Pool,
  input: RecordDecisionInput,
): Promise<StageDecision> {
  return inTransaction(pool, (cliente) => insertStageDecision(cliente, input));
}

/**
 * Lo mismo que `recordStageDecision`, dentro de una transacción ya abierta.
 * Existe para que reanudar una corrida (runs.ts) registre la decisión y cambie
 * el estado de la corrida de forma atómica.
 */
export async function insertStageDecision(
  cliente: PoolClient,
  input: RecordDecisionInput,
): Promise<StageDecision> {
  const id = randomUUID();
  const { rows } = await cliente.query<ApprovalRow>(
    `INSERT INTO stage_approvals
       (id, project_id, run_id, stage, decision, decided_by, comment, rejection_notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${CAMPOS}`,
    [
      id,
      input.projectId,
      input.runId,
      input.stage,
      input.decision,
      input.decidedBy,
      input.comment ?? null,
      input.rejectionNotes ?? [],
    ],
  );

  await recordAudit(cliente, {
    actorId: input.decidedBy,
    action: `stage.${input.decision}`,
    entityType: 'stage_approval',
    entityId: id,
    projectId: input.projectId,
    detail: { stage: input.stage, runId: input.runId },
  });

  return aDecision(rows[0]!);
}

export async function listDecisions(pool: Pool, projectId: string): Promise<StageDecision[]> {
  const { rows } = await pool.query<ApprovalRow>(
    `SELECT ${CAMPOS} FROM stage_approvals WHERE project_id = $1 ORDER BY decided_at DESC`,
    [projectId],
  );
  return rows.map(aDecision);
}
