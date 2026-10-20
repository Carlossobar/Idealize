import type { MemberWithUser, Membership, ProjectRole } from '@idealize/schemas';
import type { Pool, PoolClient } from 'pg';
import { recordAudit } from './audit.js';
import { DuplicateError, esViolacionDeUnicidad } from './errors.js';
import { inTransaction } from './pool.js';

interface MembershipRow {
  project_id: string;
  user_id: string;
  role: ProjectRole;
  invited_by: string | null;
  created_at: Date;
}

const aMembresia = (fila: MembershipRow): Membership => ({
  projectId: fila.project_id,
  userId: fila.user_id,
  role: fila.role,
  invitedBy: fila.invited_by,
  createdAt: fila.created_at.toISOString(),
});

/**
 * Rol de un usuario en un proyecto, o `null` si no participa.
 *
 * Es **la** consulta de autorización: el middleware la hace en cada petición
 * sobre un proyecto, y de su resultado salen el 403 y el 404. Por eso el índice
 * de `memberships` está por clave primaria (project_id, user_id): esta consulta
 * es la más caliente del backend.
 */
export async function findRole(
  ejecutor: Pool | PoolClient,
  projectId: string,
  userId: string,
): Promise<ProjectRole | null> {
  const { rows } = await ejecutor.query<{ role: ProjectRole }>(
    'SELECT role FROM memberships WHERE project_id = $1 AND user_id = $2',
    [projectId, userId],
  );
  return rows[0]?.role ?? null;
}

export async function listMembers(pool: Pool, projectId: string): Promise<Membership[]> {
  const { rows } = await pool.query<MembershipRow>(
    `SELECT project_id, user_id, role, invited_by, created_at
       FROM memberships WHERE project_id = $1 ORDER BY created_at`,
    [projectId],
  );
  return rows.map(aMembresia);
}

/** Miembros con su nombre y correo, para mostrarlos sin una consulta por persona. */
export async function listMembersWithUsers(
  pool: Pool,
  projectId: string,
): Promise<MemberWithUser[]> {
  const { rows } = await pool.query<MembershipRow & { email: string; display_name: string }>(
    `SELECT m.project_id, m.user_id, m.role, m.invited_by, m.created_at, u.email, u.display_name
       FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.project_id = $1 ORDER BY m.created_at`,
    [projectId],
  );
  return rows.map((fila) => ({ ...aMembresia(fila), email: fila.email, displayName: fila.display_name }));
}

/** Proyectos en los que participa un usuario, con el rol que tiene en cada uno. */
export async function listMembershipsOf(pool: Pool, userId: string): Promise<Membership[]> {
  const { rows } = await pool.query<MembershipRow>(
    `SELECT project_id, user_id, role, invited_by, created_at
       FROM memberships WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return rows.map(aMembresia);
}

export interface AddMemberInput {
  projectId: string;
  userId: string;
  role: ProjectRole;
  /** Quién invita. Queda en la bitácora: el acceso es siempre por invitación. */
  invitedBy: string;
}

export async function addMember(pool: Pool, input: AddMemberInput): Promise<Membership> {
  try {
    return await inTransaction(pool, async (cliente) => {
      const { rows } = await cliente.query<MembershipRow>(
        `INSERT INTO memberships (project_id, user_id, role, invited_by)
         VALUES ($1, $2, $3, $4)
         RETURNING project_id, user_id, role, invited_by, created_at`,
        [input.projectId, input.userId, input.role, input.invitedBy],
      );

      await recordAudit(cliente, {
        actorId: input.invitedBy,
        action: 'membership.added',
        entityType: 'membership',
        entityId: input.userId,
        projectId: input.projectId,
        detail: { role: input.role },
      });

      return aMembresia(rows[0]!);
    });
  } catch (error) {
    if (esViolacionDeUnicidad(error)) {
      throw new DuplicateError('una membresía', `${input.userId} en ${input.projectId}`);
    }
    throw error;
  }
}

/** Cambia el rol de un miembro. No sirve para transferir la propiedad. */
export async function changeRole(
  pool: Pool,
  input: { projectId: string; userId: string; role: ProjectRole; actorId: string },
): Promise<Membership | null> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<MembershipRow>(
      `UPDATE memberships SET role = $3
        WHERE project_id = $1 AND user_id = $2 AND role <> 'owner'
        RETURNING project_id, user_id, role, invited_by, created_at`,
      [input.projectId, input.userId, input.role],
    );
    if (rows[0] === undefined) return null;

    await recordAudit(cliente, {
      actorId: input.actorId,
      action: 'membership.role_changed',
      entityType: 'membership',
      entityId: input.userId,
      projectId: input.projectId,
      detail: { role: input.role },
    });

    return aMembresia(rows[0]);
  });
}

/**
 * Quita a alguien de un proyecto.
 *
 * Al dueño no: un proyecto sin dueño no tiene quién lo administre, y la base ya
 * impide que haya dos. Transferir la propiedad es otra operación.
 */
export async function removeMember(
  pool: Pool,
  input: { projectId: string; userId: string; actorId: string },
): Promise<boolean> {
  return inTransaction(pool, async (cliente) => {
    const { rowCount } = await cliente.query(
      `DELETE FROM memberships
        WHERE project_id = $1 AND user_id = $2 AND role <> 'owner'`,
      [input.projectId, input.userId],
    );
    if (rowCount === 0) return false;

    await recordAudit(cliente, {
      actorId: input.actorId,
      action: 'membership.removed',
      entityType: 'membership',
      entityId: input.userId,
      projectId: input.projectId,
    });

    return true;
  });
}
