import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
export type { Pool, PoolClient } from 'pg';

/** Carpeta de migraciones del paquete, resuelta desde el módulo compilado. */
export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/**
 * Pool de conexiones. Sin cadena explícita usa `DATABASE_URL`, que es lo que
 * inyectan el docker-compose y el despliegue.
 */
export function createPool(connectionString?: string): pg.Pool {
  const cadena = connectionString ?? process.env['DATABASE_URL'];
  if (cadena === undefined || cadena === '') {
    throw new Error('Falta DATABASE_URL: no hay a qué base conectarse.');
  }
  return new Pool({ connectionString: cadena });
}

/** Corre `accion` dentro de una transacción y la revierte si algo falla. */
export async function inTransaction<T>(
  pool: pg.Pool,
  accion: (cliente: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await accion(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (error) {
    await cliente.query('ROLLBACK');
    throw error;
  } finally {
    cliente.release();
  }
}
