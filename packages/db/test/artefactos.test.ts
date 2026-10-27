import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import {
  auditForProject,
  claimRun,
  createPool,
  createProject,
  createUser,
  findArtifact,
  listArtifacts,
  loadMigrations,
  migrateUp,
  requeueRun,
  restartStalledRun,
  saveApprovedArtifact,
  startRun,
  type SaveApprovedArtifactInput,
} from '../src/index.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

describe.skipIf(!DATABASE_URL)('artefactos aprobados (ID-95)', () => {
  let pool: Pool;
  let usuario: string;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    usuario = (
      await createUser(pool, {
        email: `artefactos-${randomUUID().slice(0, 8)}@uai.cl`,
        displayName: 'Aprobadora',
        passwordHash: 'scrypt$x$y',
      })
    ).id;
  });

  afterAll(async () => {
    await pool?.end();
  });

  const nuevoProyecto = async () =>
    (await createProject(pool, { title: 'Proyecto', rawIdea: 'Una idea', ownerId: usuario })).id;

  const aprobado = (
    projectId: string,
    cambios: Partial<SaveApprovedArtifactInput> = {},
  ): SaveApprovedArtifactInput => ({
    projectId,
    section: 'discovery',
    content: { problem: { statement: 'Algo duele' } },
    producedBy: 'A1_DISCOVERY',
    runId: randomUUID(),
    approvedBy: usuario,
    approvedAt: new Date().toISOString(),
    editedByHuman: false,
    editedBy: null,
    ...cambios,
  });

  it('guarda la primera versión con su procedencia', async () => {
    const projectId = await nuevoProyecto();
    const { artifact, changed } = await saveApprovedArtifact(pool, aprobado(projectId));

    expect(changed).toBe(true);
    expect(artifact).toMatchObject({
      section: 'discovery',
      version: 1,
      producedBy: 'A1_DISCOVERY',
      approvedBy: usuario,
      editedByHuman: false,
    });
    expect(await findArtifact(pool, projectId, 'discovery')).toEqual(artifact);
  });

  it('aprobar dos veces el mismo contenido no crea una versión nueva', async () => {
    const projectId = await nuevoProyecto();
    await saveApprovedArtifact(pool, aprobado(projectId));
    const segunda = await saveApprovedArtifact(pool, aprobado(projectId));

    // La cola entrega "al menos una vez": reprocesar no puede inflar versiones.
    expect(segunda.changed).toBe(false);
    expect(segunda.artifact.version).toBe(1);
    const bitacora = await auditForProject(pool, projectId);
    expect(bitacora.filter((e) => e.entityType === 'artifact')).toHaveLength(1);
  });

  it('un contenido distinto sube la versión y queda en la bitácora', async () => {
    const projectId = await nuevoProyecto();
    await saveApprovedArtifact(pool, aprobado(projectId));
    const editado = await saveApprovedArtifact(
      pool,
      aprobado(projectId, {
        content: { problem: { statement: 'Otra cosa duele' } },
        editedByHuman: true,
        editedBy: usuario,
      }),
    );

    expect(editado.changed).toBe(true);
    expect(editado.artifact.version).toBe(2);
    expect(editado.artifact.editedByHuman).toBe(true);
    const acciones = (await auditForProject(pool, projectId)).map((e) => e.action);
    expect(acciones).toContain('artifact.reapproved');
  });

  it('una edición humana sin autor no se puede guardar', async () => {
    const projectId = await nuevoProyecto();
    await expect(
      saveApprovedArtifact(pool, aprobado(projectId, { editedByHuman: true, editedBy: null })),
    ).rejects.toThrow();
  });

  it('lista las secciones aprobadas del proyecto', async () => {
    const projectId = await nuevoProyecto();
    await saveApprovedArtifact(pool, aprobado(projectId));
    await saveApprovedArtifact(
      pool,
      aprobado(projectId, { section: 'dataModel', producedBy: 'A2_DATAMODEL' }),
    );
    expect((await listArtifacts(pool, projectId)).map((a) => a.section).sort()).toEqual([
      'dataModel',
      'discovery',
    ]);
  });

  it('claimRun toma una corrida encolada una sola vez', async () => {
    const projectId = await nuevoProyecto();
    const corrida = await startRun(pool, {
      projectId,
      startedBy: usuario,
      enqueue: async () => undefined,
    });

    const [uno, otro] = await Promise.all([claimRun(pool, corrida.id), claimRun(pool, corrida.id)]);
    expect([uno, otro].filter((r) => r !== null)).toHaveLength(1);
    expect((uno ?? otro)!.status).toBe('running');
  });

  it('requeueRun devuelve a la cola una corrida que pausó entre pasos, una sola vez', async () => {
    const projectId = await nuevoProyecto();
    const corrida = await startRun(pool, {
      projectId,
      startedBy: usuario,
      enqueue: async () => undefined,
    });
    await claimRun(pool, corrida.id);

    expect((await requeueRun(pool, corrida.id))?.status).toBe('queued');
    // Ya no está en `running`: un segundo intento no hace nada.
    expect(await requeueRun(pool, corrida.id)).toBeNull();
  });

  it('restartStalledRun solo reanuda una corrida sin avance, y la deja en la bitácora', async () => {
    const projectId = await nuevoProyecto();
    const corrida = await startRun(pool, {
      projectId,
      startedBy: usuario,
      enqueue: async () => undefined,
    });
    await claimRun(pool, corrida.id);
    const encolados: string[] = [];
    const reanudar = (stalledAfterMs: number) =>
      restartStalledRun(pool, {
        projectId,
        runId: corrida.id,
        actorId: usuario,
        stalledAfterMs,
        enqueue: async (runId) => {
          encolados.push(runId);
        },
      });

    // Recién avanzó: no está detenida.
    expect(await reanudar(60_000)).toBeNull();

    // El trigger pisa updated_at en cada UPDATE: se fuerza el pasado sin él.
    await pool.query('ALTER TABLE runs DISABLE TRIGGER runs_updated_at');
    await pool.query(`UPDATE runs SET updated_at = now() - interval '10 minutes' WHERE id = $1`, [
      corrida.id,
    ]);
    await pool.query('ALTER TABLE runs ENABLE TRIGGER runs_updated_at');

    expect((await reanudar(60_000))?.status).toBe('queued');
    expect(encolados).toEqual([corrida.id]);
    const acciones = (await auditForProject(pool, projectId)).map((e) => e.action);
    expect(acciones).toContain('run.restarted');
  });
});
