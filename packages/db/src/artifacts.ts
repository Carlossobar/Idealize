import type { ArtifactSection, ProjectArtifact } from '@idealize/schemas';
import type { Pool } from 'pg';
import { recordAudit } from './audit.js';
import { inTransaction } from './pool.js';

interface ArtifactRow {
  project_id: string;
  section: ArtifactSection;
  content: unknown;
  version: number;
  produced_by: string;
  run_id: string;
  approved_by: string;
  approved_at: Date;
  edited_by_human: boolean;
  edited_by: string | null;
  updated_at: Date;
}

const CAMPOS = `project_id, section, content, version, produced_by, run_id, approved_by,
                approved_at, edited_by_human, edited_by, updated_at`;

const aArtefacto = (fila: ArtifactRow): ProjectArtifact => ({
  projectId: fila.project_id,
  section: fila.section,
  content: fila.content,
  version: fila.version,
  producedBy: fila.produced_by,
  runId: fila.run_id,
  approvedBy: fila.approved_by,
  approvedAt: fila.approved_at.toISOString(),
  editedByHuman: fila.edited_by_human,
  editedBy: fila.edited_by,
  updatedAt: fila.updated_at.toISOString(),
});

export interface SaveApprovedArtifactInput {
  projectId: string;
  section: ArtifactSection;
  content: unknown;
  producedBy: string;
  runId: string;
  approvedBy: string;
  approvedAt: string;
  editedByHuman: boolean;
  editedBy: string | null;
}

export interface SavedArtifact {
  artifact: ProjectArtifact;
  /** `false` si el contenido ya era ese: no hubo versión nueva ni bitácora. */
  changed: boolean;
}

/**
 * Guarda la versión aprobada de una sección.
 *
 * Es idempotente a propósito: el worker puede procesar dos veces el mismo
 * comando (la cola entrega "al menos una vez"), y aprobar dos veces el mismo
 * contenido no es un cambio. Solo un contenido distinto sube la versión y
 * deja rastro en la bitácora.
 */
export async function saveApprovedArtifact(
  pool: Pool,
  input: SaveApprovedArtifactInput,
): Promise<SavedArtifact> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<ArtifactRow & { inserted: boolean }>(
      `INSERT INTO artifacts
         (project_id, section, content, produced_by, run_id, approved_by, approved_at,
          edited_by_human, edited_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (project_id, section) DO UPDATE
         SET content = EXCLUDED.content,
             version = artifacts.version + 1,
             produced_by = EXCLUDED.produced_by,
             run_id = EXCLUDED.run_id,
             approved_by = EXCLUDED.approved_by,
             approved_at = EXCLUDED.approved_at,
             edited_by_human = EXCLUDED.edited_by_human,
             edited_by = EXCLUDED.edited_by
         WHERE artifacts.content IS DISTINCT FROM EXCLUDED.content
       RETURNING ${CAMPOS}, (xmax = 0) AS inserted`,
      [
        input.projectId,
        input.section,
        JSON.stringify(input.content),
        input.producedBy,
        input.runId,
        input.approvedBy,
        input.approvedAt,
        input.editedByHuman,
        input.editedBy,
      ],
    );

    const fila = rows[0];
    if (fila === undefined) {
      // El ON CONFLICT no actualizó porque el contenido era el mismo.
      const { rows: vigentes } = await cliente.query<ArtifactRow>(
        `SELECT ${CAMPOS} FROM artifacts WHERE project_id = $1 AND section = $2`,
        [input.projectId, input.section],
      );
      return { artifact: aArtefacto(vigentes[0]!), changed: false };
    }

    await recordAudit(cliente, {
      actorId: input.approvedBy,
      action: fila.inserted ? 'artifact.approved' : 'artifact.reapproved',
      entityType: 'artifact',
      entityId: `${input.projectId}/${input.section}`,
      projectId: input.projectId,
      detail: {
        section: input.section,
        version: fila.version,
        runId: input.runId,
        editedByHuman: input.editedByHuman,
      },
    });

    return { artifact: aArtefacto(fila), changed: true };
  });
}

export async function findArtifact(
  pool: Pool,
  projectId: string,
  section: ArtifactSection,
): Promise<ProjectArtifact | null> {
  const { rows } = await pool.query<ArtifactRow>(
    `SELECT ${CAMPOS} FROM artifacts WHERE project_id = $1 AND section = $2`,
    [projectId, section],
  );
  return rows[0] ? aArtefacto(rows[0]) : null;
}

export async function listArtifacts(pool: Pool, projectId: string): Promise<ProjectArtifact[]> {
  const { rows } = await pool.query<ArtifactRow>(
    `SELECT ${CAMPOS} FROM artifacts WHERE project_id = $1 ORDER BY section`,
    [projectId],
  );
  return rows.map(aArtefacto);
}
