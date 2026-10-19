import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import {
  DuplicateError,
  OptimisticLockError,
  addMember,
  auditForProject,
  changeRole,
  createPool,
  createProject,
  createUser,
  findProjectById,
  findRole,
  findUserByExternalIdentity,
  findUserForLogin,
  listDecisions,
  listMembers,
  listProjectsFor,
  loadMigrations,
  migrateDown,
  migrateUp,
  recordStageDecision,
  removeMember,
  updateProject,
} from '../src/index.js';

/**
 * Las invariantes del modelo se prueban contra Postgres de verdad, no contra un
 * doble: casi todas viven en restricciones de la base —claves foráneas, índices
 * únicos parciales, CHECK— y un doble las daría por buenas sin ejecutarlas.
 *
 *   docker compose up -d db
 *   DATABASE_URL=postgres://idealize_user:idealize_password@localhost:5432/idealize_db pnpm test
 *
 * Sin DATABASE_URL la suite se omite en vez de fallar, igual que la del
 * checkpointer del grafo.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

describe.skipIf(!DATABASE_URL)('modelo de datos de la plataforma', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    const migraciones = await loadMigrations(MIGRATIONS);
    // Parte de cero: la base local puede traer restos de otra corrida.
    await migrateDown(pool, migraciones, { steps: migraciones.length }).catch(() => undefined);
    await migrateUp(pool, migraciones);
  });

  afterAll(async () => {
    await pool?.end();
  });

  const nuevoUsuario = (sufijo: string) =>
    createUser(pool, {
      email: `${sufijo}-${randomUUID().slice(0, 8)}@uai.cl`,
      displayName: `Usuario ${sufijo}`,
      passwordHash: 'hash-irrelevante',
    });

  describe('usuarios', () => {
    it('crea una cuenta local y la encuentra por correo sin distinguir mayúsculas', async () => {
      const usuario = await createUser(pool, {
        email: `Mixta-${randomUUID().slice(0, 8)}@UAI.cl`,
        displayName: 'Cuenta mixta',
        passwordHash: 'hash',
      });

      const encontrada = await findUserForLogin(pool, usuario.email.toLowerCase());
      expect(encontrada?.user.id).toBe(usuario.id);
      expect(encontrada?.passwordHash).toBe('hash');
    });

    it('rechaza dos cuentas con el mismo correo escrito distinto', async () => {
      const email = `duplicado-${randomUUID().slice(0, 8)}@uai.cl`;
      await createUser(pool, { email, displayName: 'Primera', passwordHash: 'hash' });

      await expect(
        createUser(pool, {
          email: email.toUpperCase(),
          displayName: 'Segunda',
          passwordHash: 'hash',
        }),
      ).rejects.toThrow(DuplicateError);
    });

    it('encuentra una cuenta federada por el subject del proveedor, no por su correo', async () => {
      const subject = randomUUID();
      const usuario = await createUser(pool, {
        email: `sso-${randomUUID().slice(0, 8)}@uai.cl`,
        displayName: 'Cuenta SSO',
        externalProvider: 'entra-id',
        externalSubject: subject,
      });

      expect((await findUserByExternalIdentity(pool, 'entra-id', subject))?.id).toBe(usuario.id);
      expect(await findUserByExternalIdentity(pool, 'entra-id', randomUUID())).toBeNull();
    });

    it('rechaza una cuenta sin ninguna forma de autenticarse', async () => {
      await expect(
        createUser(pool, { email: `vacia-${randomUUID().slice(0, 8)}@uai.cl`, displayName: 'X' }),
      ).rejects.toThrow(/users_tiene_alguna_credencial/);
    });

    it('nunca expone el hash de la contraseña en el usuario devuelto', async () => {
      const usuario = await nuevoUsuario('sin-hash');
      expect(JSON.stringify(usuario)).not.toContain('hash-irrelevante');
    });
  });

  describe('proyectos y membresías', () => {
    it('crea el proyecto y la membresía de su dueño en el mismo acto', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Rotación de soporte',
        rawIdea: 'Organizar los turnos del equipo',
        ownerId: dueno.id,
      });

      expect(await findRole(pool, proyecto.id, dueno.id)).toBe('owner');
      expect(proyecto.version).toBe(1);
      expect(proyecto.currentStage).toBe('problem-definition');
    });

    it('es privado por defecto: quien no participa no tiene rol', async () => {
      const dueno = await nuevoUsuario('dueno');
      const extrano = await nuevoUsuario('extrano');
      const proyecto = await createProject(pool, {
        title: 'Privado',
        rawIdea: 'Idea privada',
        ownerId: dueno.id,
      });

      // El proyecto existe y se puede leer con su id, pero el extraño no tiene
      // rol: es lo que el middleware convierte en 404.
      expect(await findProjectById(pool, proyecto.id)).not.toBeNull();
      expect(await findRole(pool, proyecto.id, extrano.id)).toBeNull();
      expect(await listProjectsFor(pool, extrano.id)).toEqual([]);
    });

    it('solo lista los proyectos donde el usuario participa', async () => {
      const dueno = await nuevoUsuario('dueno');
      const invitado = await nuevoUsuario('invitado');
      const suyo = await createProject(pool, {
        title: 'Suyo',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });
      await createProject(pool, { title: 'Ajeno', rawIdea: 'Otra', ownerId: dueno.id });

      await addMember(pool, {
        projectId: suyo.id,
        userId: invitado.id,
        role: 'viewer',
        invitedBy: dueno.id,
      });

      const visibles = await listProjectsFor(pool, invitado.id);
      expect(visibles.map((p) => p.id)).toEqual([suyo.id]);
    });

    it('no admite dos dueños en el mismo proyecto', async () => {
      const dueno = await nuevoUsuario('dueno');
      const otro = await nuevoUsuario('otro');
      const proyecto = await createProject(pool, {
        title: 'Con dueño',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      await expect(
        addMember(pool, {
          projectId: proyecto.id,
          userId: otro.id,
          role: 'owner',
          invitedBy: dueno.id,
        }),
      ).rejects.toThrow();
    });

    it('no deja quitar al dueño ni degradarlo: el proyecto quedaría sin administrador', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Con dueño',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      expect(
        await removeMember(pool, {
          projectId: proyecto.id,
          userId: dueno.id,
          actorId: dueno.id,
        }),
      ).toBe(false);
      expect(
        await changeRole(pool, {
          projectId: proyecto.id,
          userId: dueno.id,
          role: 'viewer',
          actorId: dueno.id,
        }),
      ).toBeNull();
      expect(await findRole(pool, proyecto.id, dueno.id)).toBe('owner');
    });

    it('rechaza invitar dos veces a la misma persona', async () => {
      const dueno = await nuevoUsuario('dueno');
      const invitado = await nuevoUsuario('invitado');
      const proyecto = await createProject(pool, {
        title: 'Proyecto',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });
      const miembro = {
        projectId: proyecto.id,
        userId: invitado.id,
        role: 'editor' as const,
        invitedBy: dueno.id,
      };

      await addMember(pool, miembro);
      await expect(addMember(pool, miembro)).rejects.toThrow(DuplicateError);
    });

    it('guarda quién invitó a cada miembro', async () => {
      const dueno = await nuevoUsuario('dueno');
      const invitado = await nuevoUsuario('invitado');
      const proyecto = await createProject(pool, {
        title: 'Proyecto',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      await addMember(pool, {
        projectId: proyecto.id,
        userId: invitado.id,
        role: 'editor',
        invitedBy: dueno.id,
      });

      const miembros = await listMembers(pool, proyecto.id);
      expect(miembros.find((m) => m.userId === invitado.id)?.invitedBy).toBe(dueno.id);
    });
  });

  describe('bloqueo optimista', () => {
    it('sube la versión en cada escritura', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Antes',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      const actualizado = await updateProject(pool, {
        id: proyecto.id,
        expectedVersion: proyecto.version,
        actorId: dueno.id,
        title: 'Después',
      });

      expect(actualizado.version).toBe(proyecto.version + 1);
      expect(actualizado.title).toBe('Después');
    });

    it('rechaza la segunda escritura de dos personas que leyeron lo mismo', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Disputado',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      // Las dos leyeron la versión 1.
      await updateProject(pool, {
        id: proyecto.id,
        expectedVersion: 1,
        actorId: dueno.id,
        title: 'Primera edición',
      });

      await expect(
        updateProject(pool, {
          id: proyecto.id,
          expectedVersion: 1,
          actorId: dueno.id,
          title: 'Segunda edición',
        }),
      ).rejects.toThrow(OptimisticLockError);

      // Y la primera no se perdió.
      expect((await findProjectById(pool, proyecto.id))?.title).toBe('Primera edición');
    });
  });

  describe('trazabilidad', () => {
    it('anota en la bitácora quién creó el proyecto', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Con bitácora',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      const bitacora = await auditForProject(pool, proyecto.id);
      const creacion = bitacora.find((entrada) => entrada.action === 'project.created');
      expect(creacion?.actorId).toBe(dueno.id);
      expect(creacion?.detail['title']).toBe('Con bitácora');
    });

    it('anota cada cambio con su autor', async () => {
      const dueno = await nuevoUsuario('dueno');
      const invitado = await nuevoUsuario('invitado');
      const proyecto = await createProject(pool, {
        title: 'Proyecto',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      await addMember(pool, {
        projectId: proyecto.id,
        userId: invitado.id,
        role: 'editor',
        invitedBy: dueno.id,
      });
      await updateProject(pool, {
        id: proyecto.id,
        expectedVersion: 1,
        actorId: invitado.id,
        title: 'Editado por el invitado',
      });

      const acciones = (await auditForProject(pool, proyecto.id)).map((e) => ({
        action: e.action,
        actorId: e.actorId,
      }));
      expect(acciones).toContainEqual({ action: 'membership.added', actorId: dueno.id });
      expect(acciones).toContainEqual({ action: 'project.updated', actorId: invitado.id });
    });

    it('registra las decisiones de los gates y no las pisa entre sí', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Con gates',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });
      const runId = randomUUID();

      await recordStageDecision(pool, {
        projectId: proyecto.id,
        runId,
        stage: 'problem-definition',
        decision: 'rejected',
        decidedBy: dueno.id,
        rejectionNotes: ['Falta la métrica de éxito'],
      });
      await recordStageDecision(pool, {
        projectId: proyecto.id,
        runId,
        stage: 'problem-definition',
        decision: 'approved',
        decidedBy: dueno.id,
        comment: 'Ahora sí',
      });

      const decisiones = await listDecisions(pool, proyecto.id);
      expect(decisiones).toHaveLength(2);
      expect(decisiones.map((d) => d.decision).sort()).toEqual(['approved', 'rejected']);
    });

    it('no admite un rechazo sin motivo', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Con gates',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      await expect(
        recordStageDecision(pool, {
          projectId: proyecto.id,
          runId: randomUUID(),
          stage: 'data-model',
          decision: 'rejected',
          decidedBy: dueno.id,
        }),
      ).rejects.toThrow(/rechazo_con_motivo/);
    });

    it('no deja borrar a un usuario que aprobó algo', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Con historial',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });
      await recordStageDecision(pool, {
        projectId: proyecto.id,
        runId: randomUUID(),
        stage: 'mvp-scope',
        decision: 'approved',
        decidedBy: dueno.id,
      });

      await expect(pool.query('DELETE FROM users WHERE id = $1', [dueno.id])).rejects.toThrow();
    });

    it('borrar un proyecto se lleva sus membresías, pero no a sus usuarios', async () => {
      const dueno = await nuevoUsuario('dueno');
      const proyecto = await createProject(pool, {
        title: 'Efímero',
        rawIdea: 'Idea',
        ownerId: dueno.id,
      });

      await pool.query('DELETE FROM projects WHERE id = $1', [proyecto.id]);

      expect(await findRole(pool, proyecto.id, dueno.id)).toBeNull();
      const { rowCount } = await pool.query('SELECT 1 FROM users WHERE id = $1', [dueno.id]);
      expect(rowCount).toBe(1);
    });
  });

  describe('reversibilidad de las migraciones', () => {
    it('revierte y vuelve a aplicar sin dejar rastro', async () => {
      const migraciones = await loadMigrations(MIGRATIONS);

      const { reverted } = await migrateDown(pool, migraciones, { steps: migraciones.length });
      expect(reverted.length).toBe(migraciones.length);

      const { rows } = await pool.query<{ existe: boolean }>(
        `SELECT to_regclass('public.projects') IS NOT NULL AS existe`,
      );
      expect(rows[0]!.existe).toBe(false);

      const { applied } = await migrateUp(pool, migraciones);
      expect(applied.length).toBe(migraciones.length);
    });
  });
});
