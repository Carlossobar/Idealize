import type { AuditEntityType, AuditEntry } from '@idealize/schemas';
import type { Pool, PoolClient } from 'pg';

export interface AuditInput {
  /** `null` solo para acciones del propio sistema. */
  actorId: string | null;
  action: string;
  entityType: AuditEntityType;
  entityId?: string | null;
  projectId?: string | null;
  detail?: Record<string, unknown>;
}

/**
 * Anota una acción en la bitácora.
 *
 * Recibe el cliente además del pool para poder escribirse **dentro de la misma
 * transacción** que el cambio que describe: una bitácora que se guarda aparte
 * puede quedar contando algo que se revirtió.
 */
export async function recordAudit(
  ejecutor: Pool | PoolClient,
  entrada: AuditInput,
): Promise<void> {
  await ejecutor.query(
    `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, project_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      entrada.actorId,
      entrada.action,
      entrada.entityType,
      entrada.entityId ?? null,
      entrada.projectId ?? null,
      JSON.stringify(entrada.detail ?? {}),
    ],
  );
}

interface AuditRow {
  id: string;
  at: Date;
  actor_id: string | null;
  action: string;
  entity_type: AuditEntityType;
  entity_id: string | null;
  project_id: string | null;
  detail: Record<string, unknown>;
}

const aEntrada = (fila: AuditRow): AuditEntry => ({
  id: String(fila.id),
  at: fila.at.toISOString(),
  actorId: fila.actor_id,
  action: fila.action,
  entityType: fila.entity_type,
  entityId: fila.entity_id,
  projectId: fila.project_id,
  detail: fila.detail,
});

/** Bitácora de un proyecto, de lo más reciente a lo más antiguo. */
export async function auditForProject(
  pool: Pool,
  projectId: string,
  limite = 100,
): Promise<AuditEntry[]> {
  const { rows } = await pool.query<AuditRow>(
    `SELECT id, at, actor_id, action, entity_type, entity_id, project_id, detail
       FROM audit_log WHERE project_id = $1 ORDER BY at DESC, id DESC LIMIT $2`,
    [projectId, limite],
  );
  return rows.map(aEntrada);
}
