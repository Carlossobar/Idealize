import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';

/** Una migración con su ida y su vuelta. Las dos son obligatorias. */
export interface Migration {
  version: number;
  name: string;
  up: string;
  down: string;
  /** Huella del `up` aplicado, para detectar que alguien lo editó después. */
  checksum: string;
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

const NOMBRE = /^(\d{4})_([a-z0-9_]+)\.(up|down)\.sql$/;

export function checksumOf(sql: string): string {
  return createHash('sha256').update(sql).digest('hex').slice(0, 16);
}

/**
 * Empareja los archivos de migración y valida que la serie esté sana.
 *
 * Tres cosas se rechazan acá, y las tres son errores que se pagan caro más
 * tarde: una migración sin su reverso —la historia pide que sean reversibles—,
 * dos migraciones con el mismo número, y un hueco en la numeración, que casi
 * siempre significa que alguien borró un archivo que ya estaba aplicado en otra
 * base.
 */
export function pairMigrationFiles(
  archivos: readonly string[],
  contenido: (archivo: string) => string,
): Migration[] {
  const porVersion = new Map<number, { name: string; up?: string; down?: string }>();

  for (const archivo of archivos) {
    const match = NOMBRE.exec(archivo);
    if (match === null) {
      if (archivo.endsWith('.sql')) {
        throw new MigrationError(
          `"${archivo}" no sigue el patrón NNNN_nombre.up.sql / NNNN_nombre.down.sql.`,
        );
      }
      continue;
    }

    const version = Number(match[1]);
    const name = match[2]!;
    const direccion = match[3] as 'up' | 'down';
    const actual = porVersion.get(version) ?? { name };

    if (actual.name !== name) {
      throw new MigrationError(
        `La versión ${version} aparece con dos nombres distintos: "${actual.name}" y "${name}".`,
      );
    }
    if (actual[direccion] !== undefined) {
      throw new MigrationError(`La versión ${version} tiene dos archivos "${direccion}".`);
    }

    porVersion.set(version, { ...actual, [direccion]: contenido(archivo) });
  }

  const versiones = [...porVersion.keys()].sort((a, b) => a - b);

  return versiones.map((version, indice) => {
    const entrada = porVersion.get(version)!;
    if (entrada.up === undefined || entrada.down === undefined) {
      throw new MigrationError(
        `La migración ${version} (${entrada.name}) no tiene su archivo "${entrada.up === undefined ? 'up' : 'down'}": una migración sin reverso no es reversible.`,
      );
    }
    if (version !== indice + 1) {
      throw new MigrationError(
        `Hueco en la numeración: se esperaba la versión ${indice + 1} y está la ${version}.`,
      );
    }

    return {
      version,
      name: entrada.name,
      up: entrada.up,
      down: entrada.down,
      checksum: checksumOf(entrada.up),
    };
  });
}

/** Lee y valida las migraciones de un directorio. */
export async function loadMigrations(directorio: string): Promise<Migration[]> {
  const archivos = await readdir(directorio);
  const contenidos = new Map<string, string>();
  for (const archivo of archivos) {
    if (archivo.endsWith('.sql')) {
      contenidos.set(archivo, await readFile(join(directorio, archivo), 'utf8'));
    }
  }
  return pairMigrationFiles(archivos, (archivo) => contenidos.get(archivo)!);
}

const TABLA_DE_CONTROL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version    integer PRIMARY KEY,
    name       text NOT NULL,
    checksum   text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )
`;

export interface AppliedMigration {
  version: number;
  name: string;
  checksum: string;
  applied_at: Date;
}

export async function appliedMigrations(pool: Pool): Promise<AppliedMigration[]> {
  await pool.query(TABLA_DE_CONTROL);
  const { rows } = await pool.query<AppliedMigration>(
    'SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version',
  );
  return rows;
}

/**
 * Una migración ya aplicada cuyo SQL cambió después.
 *
 * Es el error más silencioso de todos: la base de quien la aplicó antes y la de
 * quien la aplica ahora quedan distintas, y nada lo delata hasta que algo falla
 * en producción y no en local.
 */
function assertSinDeriva(migraciones: readonly Migration[], aplicadas: readonly AppliedMigration[]) {
  for (const aplicada of aplicadas) {
    const migracion = migraciones.find((m) => m.version === aplicada.version);
    if (migracion === undefined) {
      throw new MigrationError(
        `La migración ${aplicada.version} (${aplicada.name}) está aplicada en la base pero su archivo ya no existe.`,
      );
    }
    if (migracion.checksum !== aplicada.checksum) {
      throw new MigrationError(
        `La migración ${aplicada.version} (${aplicada.name}) cambió después de aplicarse. ` +
          'Crea una migración nueva en vez de editar una que ya corrió.',
      );
    }
  }
}

export interface MigrateResult {
  applied: Migration[];
  reverted: Migration[];
}

/**
 * Aplica las migraciones pendientes, cada una en su propia transacción.
 *
 * Una transacción por migración y no una para todas: si la tercera falla, las
 * dos primeras quedan aplicadas y anotadas, que es lo que permite reintentar
 * desde donde quedó en vez de volver a empezar.
 */
export async function migrateUp(
  pool: Pool,
  migraciones: readonly Migration[],
  options: { to?: number } = {},
): Promise<MigrateResult> {
  const aplicadas = await appliedMigrations(pool);
  assertSinDeriva(migraciones, aplicadas);

  const yaAplicadas = new Set(aplicadas.map((fila) => fila.version));
  const tope = options.to ?? Number.MAX_SAFE_INTEGER;
  const pendientes = migraciones.filter(
    (migracion) => !yaAplicadas.has(migracion.version) && migracion.version <= tope,
  );

  const applied: Migration[] = [];
  for (const migracion of pendientes) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query(migracion.up);
      await cliente.query(
        'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
        [migracion.version, migracion.name, migracion.checksum],
      );
      await cliente.query('COMMIT');
      applied.push(migracion);
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw new MigrationError(
        `La migración ${migracion.version} (${migracion.name}) falló y se revirtió: ${(error as Error).message}`,
      );
    } finally {
      cliente.release();
    }
  }

  return { applied, reverted: [] };
}

/** Revierte las últimas `steps` migraciones aplicadas, de la más nueva a la más vieja. */
export async function migrateDown(
  pool: Pool,
  migraciones: readonly Migration[],
  options: { steps?: number } = {},
): Promise<MigrateResult> {
  const aplicadas = await appliedMigrations(pool);
  assertSinDeriva(migraciones, aplicadas);

  const aRevertir = [...aplicadas]
    .sort((a, b) => b.version - a.version)
    .slice(0, options.steps ?? 1);

  const reverted: Migration[] = [];
  for (const fila of aRevertir) {
    const migracion = migraciones.find((m) => m.version === fila.version)!;
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query(migracion.down);
      await cliente.query('DELETE FROM schema_migrations WHERE version = $1', [migracion.version]);
      await cliente.query('COMMIT');
      reverted.push(migracion);
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw new MigrationError(
        `Revertir la migración ${migracion.version} (${migracion.name}) falló: ${(error as Error).message}`,
      );
    } finally {
      cliente.release();
    }
  }

  return { applied: [], reverted };
}

export interface MigrationStatus {
  version: number;
  name: string;
  applied: boolean;
  appliedAt: Date | null;
}

export async function migrationStatus(
  pool: Pool,
  migraciones: readonly Migration[],
): Promise<MigrationStatus[]> {
  const aplicadas = await appliedMigrations(pool);
  const porVersion = new Map(aplicadas.map((fila) => [fila.version, fila]));

  return migraciones.map((migracion) => {
    const aplicada = porVersion.get(migracion.version);
    return {
      version: migracion.version,
      name: migracion.name,
      applied: aplicada !== undefined,
      appliedAt: aplicada?.applied_at ?? null,
    };
  });
}
