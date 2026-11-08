import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Pool } from '@idealize/db';
import {
  addMember,
  createPool,
  createProject,
  createUser,
  loadMigrations,
  migrateUp,
} from '@idealize/db';
import type { PlatformUser, ProjectRole, ProjectSummary } from '@idealize/schemas';
import { createApp, signSession } from '../src/index.js';

/**
 * Matriz rol × endpoint × proyecto ajeno (ID-27, y el esqueleto de ID-24).
 *
 * Corre la API entera en proceso contra Postgres de verdad. La autorización se
 * prueba así o no se prueba: con la base doblada, la consulta de membresía —que
 * es toda la autorización— nunca se ejecuta.
 *
 *   docker compose up -d db
 *   DATABASE_URL=postgres://idealize_user:idealize_password@localhost:5432/idealize_db pnpm test
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);
const SECRET = 'un-secreto-de-pruebas-largo-de-mas-de-32-caracteres';

describe.skipIf(!DATABASE_URL)('matriz de autorización', () => {
  let pool: Pool;
  let app: Express;

  /** Usuarios del escenario: el dueño, un editor, un mirón y un extraño. */
  let dueno: PlatformUser;
  let editor: PlatformUser;
  let viewer: PlatformUser;
  let extrano: PlatformUser;
  let proyecto: ProjectSummary;
  /** Proyecto del extraño, que los demás no deben poder ni ver. */
  let ajeno: ProjectSummary;

  const token = (usuario: PlatformUser) =>
    signSession({ sub: usuario.id, email: usuario.email, via: 'local' }, SECRET);

  const como = (usuario: PlatformUser) => ({ Authorization: `Bearer ${token(usuario)}` });

  const nuevoUsuario = (nombre: string) =>
    createUser(pool, {
      email: `${nombre}-${randomUUID().slice(0, 8)}@uai.cl`,
      displayName: nombre,
      passwordHash: 'hash',
    });

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    app = createApp({ pool, sessionSecret: SECRET });

    dueno = await nuevoUsuario('dueno');
    editor = await nuevoUsuario('editor');
    viewer = await nuevoUsuario('viewer');
    extrano = await nuevoUsuario('extrano');

    proyecto = await createProject(pool, {
      title: 'Rotación de soporte',
      rawIdea: 'Organizar los turnos del equipo',
      ownerId: dueno.id,
    });
    ajeno = await createProject(pool, {
      title: 'Proyecto del extraño',
      rawIdea: 'Nada que ver',
      ownerId: extrano.id,
    });

    for (const [usuario, role] of [
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as [PlatformUser, ProjectRole][]) {
      await addMember(pool, {
        projectId: proyecto.id,
        userId: usuario.id,
        role,
        invitedBy: dueno.id,
      });
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe('sin identidad', () => {
    const rutas = [
      ['get', '/proyectos'],
      ['post', '/proyectos'],
      ['get', '/proyectos/:id'],
      ['patch', '/proyectos/:id'],
      ['get', '/proyectos/:id/miembros'],
      ['post', '/proyectos/:id/miembros'],
      ['get', '/proyectos/:id/bitacora'],
    ] as const;

    for (const [metodo, plantilla] of rutas) {
      it(`responde 401 en ${metodo.toUpperCase()} ${plantilla}`, async () => {
        const ruta = plantilla.replace(':id', proyecto.id);
        const respuesta = await request(app)[metodo](ruta).send({});
        expect(respuesta.status).toBe(401);
      });
    }

    it('no acepta un token firmado con otro secreto', async () => {
      const falso = signSession({ sub: dueno.id, email: dueno.email, via: 'local' }, 'otro-secreto');
      const respuesta = await request(app)
        .get(`/proyectos/${proyecto.id}`)
        .set('Authorization', `Bearer ${falso}`);
      expect(respuesta.status).toBe(401);
    });

    it('no acepta un token expirado', async () => {
      const vencido = signSession(
        { sub: dueno.id, email: dueno.email, via: 'local' },
        SECRET,
        { ttlSeconds: -10 },
      );
      const respuesta = await request(app)
        .get(`/proyectos/${proyecto.id}`)
        .set('Authorization', `Bearer ${vencido}`);
      expect(respuesta.status).toBe(401);
    });

    it('no acepta un token con la carga alterada', async () => {
      const valido = token(viewer);
      const [cabecera, , firma] = valido.split('.');
      const otraCarga = Buffer.from(
        JSON.stringify({ sub: dueno.id, email: dueno.email, via: 'local', exp: 9_999_999_999 }),
      ).toString('base64url');

      const respuesta = await request(app)
        .get(`/proyectos/${proyecto.id}`)
        .set('Authorization', `Bearer ${cabecera}.${otraCarga}.${firma}`);
      expect(respuesta.status).toBe(401);
    });

    it('deja pasar /health, que es lo único público', async () => {
      const respuesta = await request(app).get('/health');
      expect(respuesta.status).toBe(200);
    });
  });

  describe('con identidad, sobre un proyecto ajeno', () => {
    it('responde 404 al leerlo, no 403', async () => {
      const respuesta = await request(app).get(`/proyectos/${ajeno.id}`).set(como(dueno));
      expect(respuesta.status).toBe(404);
    });

    it('responde igual ante un proyecto ajeno que ante uno inexistente', async () => {
      const inexistente = randomUUID();
      const [aAjeno, aInexistente] = await Promise.all([
        request(app).get(`/proyectos/${ajeno.id}`).set(como(dueno)),
        request(app).get(`/proyectos/${inexistente}`).set(como(dueno)),
      ]);

      // Si una respuesta se distinguiera de la otra, probar identificadores
      // revelaría qué proyectos existen.
      expect(aAjeno.status).toBe(aInexistente.status);
      expect(aAjeno.body).toEqual(aInexistente.body);
    });

    it('responde 404 al intentar editarlo', async () => {
      const respuesta = await request(app)
        .patch(`/proyectos/${ajeno.id}`)
        .set(como(dueno))
        .send({ title: 'Secuestrado', version: 1 });
      expect(respuesta.status).toBe(404);
    });

    it('responde 404 al listar sus miembros', async () => {
      const respuesta = await request(app)
        .get(`/proyectos/${ajeno.id}/miembros`)
        .set(como(editor));
      expect(respuesta.status).toBe(404);
    });

    it('responde 404 al intentar invitarse a sí mismo', async () => {
      const respuesta = await request(app)
        .post(`/proyectos/${ajeno.id}/miembros`)
        .set(como(dueno))
        .send({ userId: dueno.id, role: 'editor' });
      expect(respuesta.status).toBe(404);
    });

    it('no lo incluye en el listado del usuario', async () => {
      const respuesta = await request(app).get('/proyectos').set(como(dueno));
      const ids = (respuesta.body as { projects: ProjectSummary[] }).projects.map((p) => p.id);

      expect(ids).toContain(proyecto.id);
      expect(ids).not.toContain(ajeno.id);
    });

    it('tampoco lo deja ver en su bitácora', async () => {
      const respuesta = await request(app)
        .get(`/proyectos/${ajeno.id}/bitacora`)
        .set(como(viewer));
      expect(respuesta.status).toBe(404);
    });
  });

  describe('con identidad y membresía, pero sin rol suficiente', () => {
    it('el viewer no puede editar: 403', async () => {
      const respuesta = await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(viewer))
        .send({ title: 'Editado por un mirón', version: proyecto.version });

      expect(respuesta.status).toBe(403);
      expect(respuesta.body).toMatchObject({ error: 'SIN_PERMISO' });
    });

    it('el editor no puede invitar: 403', async () => {
      const respuesta = await request(app)
        .post(`/proyectos/${proyecto.id}/miembros`)
        .set(como(editor))
        .send({ userId: extrano.id, role: 'viewer' });
      expect(respuesta.status).toBe(403);
    });

    it('el editor no puede expulsar a nadie: 403', async () => {
      const respuesta = await request(app)
        .delete(`/proyectos/${proyecto.id}/miembros/${viewer.id}`)
        .set(como(editor));
      expect(respuesta.status).toBe(403);
    });

    it('el 403 dice qué rol hace falta, porque el recurso ya lo conoce', async () => {
      const respuesta = await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(viewer))
        .send({ title: 'X', version: proyecto.version });
      expect(respuesta.body.message).toContain('viewer');
    });
  });

  describe('el rol se resuelve en el backend, no lo elige el cliente', () => {
    it('ignora un rol enviado en el cuerpo', async () => {
      const respuesta = await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(viewer))
        .send({ title: 'Con rol falso', version: proyecto.version, role: 'owner' });
      expect(respuesta.status).toBe(403);
    });

    it('ignora un rol enviado en una cabecera', async () => {
      const respuesta = await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(viewer))
        .set('X-Role', 'owner')
        .send({ title: 'Con cabecera falsa', version: proyecto.version });
      expect(respuesta.status).toBe(403);
    });

    it('no deja invitar a alguien como dueño', async () => {
      const respuesta = await request(app)
        .post(`/proyectos/${proyecto.id}/miembros`)
        .set(como(dueno))
        .send({ userId: extrano.id, role: 'owner' });
      expect(respuesta.status).toBe(400);
    });
  });

  describe('el camino legítimo sigue funcionando', () => {
    it('el viewer puede leer el proyecto y sabe con qué rol', async () => {
      const respuesta = await request(app).get(`/proyectos/${proyecto.id}`).set(como(viewer));
      expect(respuesta.status).toBe(200);
      expect(respuesta.body).toMatchObject({ id: proyecto.id, role: 'viewer' });
    });

    it('el editor puede editar y la versión avanza', async () => {
      const antes = await request(app).get(`/proyectos/${proyecto.id}`).set(como(editor));
      const respuesta = await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(editor))
        .send({ title: 'Editado por el editor', version: antes.body.version });

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.version).toBe(antes.body.version + 1);
    });

    it('una edición con la versión vieja da 409 y no pisa la nueva', async () => {
      const antes = await request(app).get(`/proyectos/${proyecto.id}`).set(como(editor));

      await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(editor))
        .send({ title: 'Primera', version: antes.body.version });

      const segunda = await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(dueno))
        .send({ title: 'Segunda', version: antes.body.version });

      expect(segunda.status).toBe(409);
      const ahora = await request(app).get(`/proyectos/${proyecto.id}`).set(como(editor));
      expect(ahora.body.title).toBe('Primera');
    });

    it('el dueño puede invitar, y el invitado pasa a ver el proyecto', async () => {
      const invitado = await nuevoUsuario('invitado');

      const invitacion = await request(app)
        .post(`/proyectos/${proyecto.id}/miembros`)
        .set(como(dueno))
        .send({ userId: invitado.id, role: 'viewer' });
      expect(invitacion.status).toBe(201);

      const lectura = await request(app).get(`/proyectos/${proyecto.id}`).set(como(invitado));
      expect(lectura.status).toBe(200);
    });

    it('al expulsar a alguien, deja de ver el proyecto de inmediato', async () => {
      const efimero = await nuevoUsuario('efimero');
      await request(app)
        .post(`/proyectos/${proyecto.id}/miembros`)
        .set(como(dueno))
        .send({ userId: efimero.id, role: 'viewer' });

      const expulsion = await request(app)
        .delete(`/proyectos/${proyecto.id}/miembros/${efimero.id}`)
        .set(como(dueno));
      expect(expulsion.status).toBe(204);

      const despues = await request(app).get(`/proyectos/${proyecto.id}`).set(como(efimero));
      expect(despues.status).toBe(404);
    });

    it('cualquiera puede crear su propio proyecto y queda como dueño', async () => {
      const respuesta = await request(app)
        .post('/proyectos')
        .set(como(extrano))
        .send({ title: 'Nuevo', rawIdea: 'Una idea cualquiera' });

      expect(respuesta.status).toBe(201);
      const suyo = await request(app)
        .get(`/proyectos/${respuesta.body.id}`)
        .set(como(extrano));
      expect(suyo.body.role).toBe('owner');
    });
  });

  describe('entrada inválida', () => {
    // El título es opcional (C2 lo propone a partir de la idea); la idea no.
    it('rechaza un proyecto sin idea', async () => {
      const respuesta = await request(app)
        .post('/proyectos')
        .set(como(dueno))
        .send({ title: 'Sin idea' });
      expect(respuesta.status).toBe(400);
    });

    it('exige la versión al editar: sin ella no hay forma de detectar conflictos', async () => {
      const respuesta = await request(app)
        .patch(`/proyectos/${proyecto.id}`)
        .set(como(dueno))
        .send({ title: 'Sin versión' });
      expect(respuesta.status).toBe(400);
    });

    it('una ruta que no existe también responde 404', async () => {
      const respuesta = await request(app).get('/no-existe').set(como(dueno));
      expect(respuesta.status).toBe(404);
    });
  });
});
