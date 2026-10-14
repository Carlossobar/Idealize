import { randomUUID } from 'node:crypto';
import type { PlatformUser } from '@idealize/schemas';
import type { Pool } from 'pg';
import { recordAudit } from './audit.js';
import { DuplicateError, esViolacionDeUnicidad } from './errors.js';
import { inTransaction } from './pool.js';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string | null;
  external_provider: string | null;
  external_subject: string | null;
  created_at: Date;
  version: number;
}

const aUsuario = (fila: UserRow): PlatformUser => ({
  id: fila.id,
  email: fila.email,
  displayName: fila.display_name,
  externalProvider: fila.external_provider,
  createdAt: fila.created_at.toISOString(),
  version: fila.version,
});

const CAMPOS = `id, email, display_name, password_hash, external_provider, external_subject,
                created_at, version`;

export interface CreateUserInput {
  email: string;
  displayName: string;
  /** Hash ya calculado. Esta capa nunca ve una contraseña en claro. */
  passwordHash?: string | null;
  externalProvider?: string | null;
  externalSubject?: string | null;
}

export async function createUser(pool: Pool, input: CreateUserInput): Promise<PlatformUser> {
  const id = randomUUID();

  try {
    return await inTransaction(pool, async (cliente) => {
      const { rows } = await cliente.query<UserRow>(
        `INSERT INTO users (id, email, display_name, password_hash, external_provider, external_subject)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${CAMPOS}`,
        [
          id,
          input.email,
          input.displayName,
          input.passwordHash ?? null,
          input.externalProvider ?? null,
          input.externalSubject ?? null,
        ],
      );

      await recordAudit(cliente, {
        actorId: id,
        action: 'user.created',
        entityType: 'user',
        entityId: id,
        detail: { via: input.externalProvider ?? 'local' },
      });

      return aUsuario(rows[0]!);
    });
  } catch (error) {
    if (esViolacionDeUnicidad(error)) {
      throw new DuplicateError('un usuario', input.email);
    }
    throw error;
  }
}

export async function findUserById(pool: Pool, id: string): Promise<PlatformUser | null> {
  const { rows } = await pool.query<UserRow>(`SELECT ${CAMPOS} FROM users WHERE id = $1`, [id]);
  return rows[0] ? aUsuario(rows[0]) : null;
}

/** Usuario con su hash, solo para el flujo de login local. */
export async function findUserForLogin(
  pool: Pool,
  email: string,
): Promise<{ user: PlatformUser; passwordHash: string | null } | null> {
  const { rows } = await pool.query<UserRow>(
    `SELECT ${CAMPOS} FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  const fila = rows[0];
  return fila ? { user: aUsuario(fila), passwordHash: fila.password_hash } : null;
}

/**
 * Busca por la identidad que el proveedor garantiza estable.
 *
 * Nunca por correo: un IdP puede cambiar el correo de una cuenta, y casar por
 * correo permitiría que alguien que registra ese buzón en otro proveedor entre
 * como si fuera la misma persona.
 */
export async function findUserByExternalIdentity(
  pool: Pool,
  provider: string,
  subject: string,
): Promise<PlatformUser | null> {
  const { rows } = await pool.query<UserRow>(
    `SELECT ${CAMPOS} FROM users WHERE external_provider = $1 AND external_subject = $2`,
    [provider, subject],
  );
  return rows[0] ? aUsuario(rows[0]) : null;
}

export interface ExternalProfileInput {
  provider: string;
  subject: string;
  email: string;
  displayName: string;
}

/**
 * Sincroniza correo y nombre de una cuenta federada con lo que dice su IdP.
 *
 * Devuelve `null` si nadie entró nunca con esa identidad: el proveedor avisa de
 * cambios en todas sus cuentas, no solo en las que ya usaron Idealize, y crear
 * acá una cuenta por cada aviso poblaría la plataforma con gente que no vino.
 *
 * No lleva bloqueo optimista: quien manda es el proveedor y el último aviso
 * describe el estado vigente, así que no hay una edición ajena que proteger.
 */
export async function updateExternalUserProfile(
  pool: Pool,
  input: ExternalProfileInput,
): Promise<PlatformUser | null> {
  try {
    return await inTransaction(pool, async (cliente) => {
      const { rows } = await cliente.query<UserRow>(
        `UPDATE users
            SET email = $3, display_name = $4, version = version + 1
          WHERE external_provider = $1 AND external_subject = $2
            AND (email IS DISTINCT FROM $3 OR display_name IS DISTINCT FROM $4)
          RETURNING ${CAMPOS}`,
        [input.provider, input.subject, input.email, input.displayName],
      );

      const fila = rows[0];
      if (fila === undefined) {
        // O no existe, o ya estaba al día: un reintento del proveedor no debe
        // dejar una entrada nueva en la bitácora por un cambio que no ocurrió.
        const { rows: actuales } = await cliente.query<UserRow>(
          `SELECT ${CAMPOS} FROM users WHERE external_provider = $1 AND external_subject = $2`,
          [input.provider, input.subject],
        );
        return actuales[0] ? aUsuario(actuales[0]) : null;
      }

      await recordAudit(cliente, {
        actorId: null,
        action: 'user.profile_synced',
        entityType: 'user',
        entityId: fila.id,
        detail: { via: input.provider },
      });

      return aUsuario(fila);
    });
  } catch (error) {
    if (esViolacionDeUnicidad(error)) {
      throw new DuplicateError('un usuario', input.email);
    }
    throw error;
  }
}
