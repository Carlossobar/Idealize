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
