/**
 * Migraciones de la plataforma (ID-26).
 *
 *   pnpm --filter @idealize/db migrate status
 *   pnpm --filter @idealize/db migrate up
 *   pnpm --filter @idealize/db migrate down [pasos]
 *
 * Lee `DATABASE_URL`. Cada migración corre en su propia transacción, así que
 * un fallo a mitad de la serie deja aplicadas las anteriores y permite
 * reintentar desde ahí.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPool,
  loadMigrations,
  migrateDown,
  migrateUp,
  migrationStatus,
} from '../src/index.js';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

async function main(): Promise<void> {
  const comando = process.argv[2] ?? 'status';
  const migraciones = await loadMigrations(MIGRATIONS);
  const pool = createPool();

  try {
    if (comando === 'status') {
      for (const fila of await migrationStatus(pool, migraciones)) {
        const marca = fila.applied ? `aplicada ${fila.appliedAt?.toISOString()}` : 'pendiente';
        console.log(`  ${String(fila.version).padStart(4, '0')} ${fila.name.padEnd(24)} ${marca}`);
      }
      return;
    }

    if (comando === 'up') {
      const { applied } = await migrateUp(pool, migraciones);
      console.log(
        applied.length === 0
          ? 'Sin migraciones pendientes.'
          : applied.map((m) => `  aplicada ${m.version} ${m.name}`).join('\n'),
      );
      return;
    }

    if (comando === 'down') {
      const pasos = Number(process.argv[3] ?? '1');
      const { reverted } = await migrateDown(pool, migraciones, { steps: pasos });
      console.log(
        reverted.length === 0
          ? 'No hay nada aplicado que revertir.'
          : reverted.map((m) => `  revertida ${m.version} ${m.name}`).join('\n'),
      );
      return;
    }

    console.error(`Comando desconocido: "${comando}". Usa status, up o down.`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

await main();
