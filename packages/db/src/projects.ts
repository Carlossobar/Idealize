import { randomUUID } from 'node:crypto';
import type { ProjectSummary, StageId } from '@idealize/schemas';
import type { Pool } from 'pg';
import { recordAudit } from './audit.js';
import { NotFoundError, OptimisticLockError } from './errors.js';
import { inTransaction } from './pool.js';

interface ProjectRow {
  id: string;
  title: string;
  raw_idea: string;
  owner_id: string;
  current_stage: StageId;
  created_at: Date;
  updated_at: Date;
  version: number;
}

const CAMPOS = 'id, title, raw_idea, owner_id, current_stage, created_at, updated_at, version';

const aProyecto = (fila: ProjectRow): ProjectSummary => ({
  id: fila.id,
  title: fila.title,
  rawIdea: fila.raw_idea,
  ownerId: fila.owner_id,
  currentStage: fila.current_stage,
  createdAt: fila.created_at.toISOString(),
  updatedAt: fila.updated_at.toISOString(),
  version: fila.version,
});

export interface CreateProjectInput {
  title: string;
  rawIdea: string;
  ownerId: string;
}

/**
 * Crea el proyecto y la membresía de su dueño en una sola transacción.
 *
 * Las dos cosas o pasan juntas o no pasan: un proyecto sin membresía sería un
 * proyecto que nadie puede abrir —ni su creador—, porque la autorización mira
 * `memberships` y no `owner_id`.
 */
export async function createProject(
  pool: Pool,
  input: CreateProjectInput,
): Promise<ProjectSummary> {
  const id = randomUUID();

  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<ProjectRow>(
      `INSERT INTO projects (id, title, raw_idea, owner_id)
       VALUES ($1, $2, $3, $4) RETURNING ${CAMPOS}`,
      [id, input.title, input.rawIdea, input.ownerId],
    );

    await cliente.query(
      `INSERT INTO memberships (project_id, user_id, role, invited_by)
       VALUES ($1, $2, 'owner', $2)`,
      [id, input.ownerId],
    );

    await recordAudit(cliente, {
      actorId: input.ownerId,
      action: 'project.created',
      entityType: 'project',
      entityId: id,
      projectId: id,
      detail: { title: input.title },
    });

    return aProyecto(rows[0]!);
  });
}

export async function findProjectById(pool: Pool, id: string): Promise<ProjectSummary | null> {
  const { rows } = await pool.query<ProjectRow>(`SELECT ${CAMPOS} FROM projects WHERE id = $1`, [
    id,
  ]);
  return rows[0] ? aProyecto(rows[0]) : null;
}

/** Proyectos que un usuario puede ver, que son exactamente aquellos donde participa. */
export async function listProjectsFor(pool: Pool, userId: string): Promise<ProjectSummary[]> {
  const { rows } = await pool.query<ProjectRow>(
    `SELECT ${CAMPOS.split(', ')
      .map((campo) => `p.${campo}`)
      .join(', ')}
       FROM projects p
       JOIN memberships m ON m.project_id = p.id
      WHERE m.user_id = $1
      ORDER BY p.updated_at DESC`,
    [userId],
  );
  return rows.map(aProyecto);
}

export interface UpdateProjectInput {
  id: string;
  /** Versión que el cliente leyó. Si ya no es la vigente, la escritura falla. */
  expectedVersion: number;
  actorId: string;
  title?: string;
  currentStage?: StageId;
}

/**
 * Actualiza un proyecto con bloqueo optimista.
 *
 * La condición `version = $expected` es lo que impide la pérdida silenciosa:
 * si otra persona guardó entremedio, ninguna fila coincide y la escritura no
 * ocurre, en vez de sobrescribir su trabajo sin avisar.
 */
export async function updateProject(
  pool: Pool,
  input: UpdateProjectInput,
): Promise<ProjectSummary> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<ProjectRow>(
      `UPDATE projects
          SET title = COALESCE($3, title),
              current_stage = COALESCE($4, current_stage),
              version = version + 1
        WHERE id = $1 AND version = $2
        RETURNING ${CAMPOS}`,
      [input.id, input.expectedVersion, input.title ?? null, input.currentStage ?? null],
    );

    if (rows[0] === undefined) {
      const { rowCount } = await cliente.query('SELECT 1 FROM projects WHERE id = $1', [input.id]);
      if (rowCount === 0) throw new NotFoundError('el proyecto', input.id);
      throw new OptimisticLockError('El proyecto', input.id, input.expectedVersion);
    }

    await recordAudit(cliente, {
      actorId: input.actorId,
      action: 'project.updated',
      entityType: 'project',
      entityId: input.id,
      projectId: input.id,
      detail: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.currentStage !== undefined ? { currentStage: input.currentStage } : {}),
      },
    });

    return aProyecto(rows[0]);
  });
}
