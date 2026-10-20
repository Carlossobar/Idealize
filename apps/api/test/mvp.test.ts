import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Pool } from '@idealize/db';
import { createPool, loadMigrations, migrateUp, saveApprovedArtifact } from '@idealize/db';
import { createApp, type PublicConfig } from '../src/index.js';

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

const CONFIG: PublicConfig = {
  llm: { mode: 'demo' },
  demoIdeas: [{ id: 'caso', title: 'Caso', rawIdea: 'Una idea de ejemplo' }],
  auth: { local: true, entraId: false, clerk: { publishableKey: 'pk_test_abc' } },
};

describe('configuración pública', () => {
  it('responde sin sesión lo que la web necesita para mostrar el login', async () => {
    const app = createApp({ pool: {} as Pool, sessionSecret: SECRET, publicConfig: CONFIG });
    const respuesta = await request(app).get('/config');
    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual(CONFIG);
  });

  it('sin configuración explícita, dice lo mínimo', async () => {
    const app = createApp({ pool: {} as Pool, sessionSecret: SECRET });
    expect((await request(app).get('/config')).body).toMatchObject({
      auth: { local: true, entraId: false, clerk: null },
    });
  });
});

describe.skipIf(!DATABASE_URL)('proyectos para la app web', () => {
  let pool: Pool;
  let app: Express;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    app = createApp({ pool, sessionSecret: SECRET, secureCookies: false });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const registrar = async (nombre: string) => {
    const email = `${nombre}-${randomUUID().slice(0, 8)}@uai.cl`;
    const r = await request(app)
      .post('/auth/registro')
      .send({ email, displayName: nombre, password: 'contraseña-larga-1' });
    return { email, id: r.body.user.id as string, auth: `Bearer ${r.body.token}` };
  };

  const proyecto = async (auth: string) =>
    (
      await request(app)
        .post('/proyectos')
        .set('Authorization', auth)
        .send({ title: 'Proyecto', rawIdea: 'Una idea' })
    ).body.id as string;

  it('el dueño invita por correo y la lista muestra nombre y correo', async () => {
    const duena = await registrar('duena');
    const invitado = await registrar('invitado');
    const id = await proyecto(duena.auth);

    const invitacion = await request(app)
      .post(`/proyectos/${id}/miembros`)
      .set('Authorization', duena.auth)
      .send({ email: invitado.email, role: 'editor' });
    expect(invitacion.status).toBe(201);

    const miembros = await request(app)
      .get(`/proyectos/${id}/miembros`)
      .set('Authorization', invitado.auth);
    expect(miembros.status).toBe(200);
    expect(miembros.body.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: duena.id, role: 'owner', displayName: 'duena' }),
        expect.objectContaining({ email: invitado.email, role: 'editor' }),
      ]),
    );
  });

  it('invitar un correo sin cuenta lo dice, para pedirle que se registre', async () => {
    const duena = await registrar('duena');
    const id = await proyecto(duena.auth);
    const r = await request(app)
      .post(`/proyectos/${id}/miembros`)
      .set('Authorization', duena.auth)
      .send({ email: `nadie-${randomUUID()}@uai.cl`, role: 'viewer' });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/registre/);
  });

  it('exige userId o email, uno de los dos', async () => {
    const duena = await registrar('duena');
    const id = await proyecto(duena.auth);
    const r = await request(app)
      .post(`/proyectos/${id}/miembros`)
      .set('Authorization', duena.auth)
      .send({ role: 'viewer' });
    expect(r.status).toBe(400);
  });

  it('los artefactos aprobados los ve un miembro y no un ajeno', async () => {
    const duena = await registrar('duena');
    const ajeno = await registrar('ajeno');
    const id = await proyecto(duena.auth);
    await saveApprovedArtifact(pool, {
      projectId: id,
      section: 'discovery',
      content: { problem: { statement: 'Algo duele' } },
      producedBy: 'A1_DISCOVERY',
      runId: randomUUID(),
      approvedBy: duena.id,
      approvedAt: new Date().toISOString(),
      editedByHuman: false,
      editedBy: null,
    });

    const propio = await request(app)
      .get(`/proyectos/${id}/artefactos`)
      .set('Authorization', duena.auth);
    expect(propio.body.artifacts).toEqual([
      expect.objectContaining({ section: 'discovery', version: 1 }),
    ]);

    const ajena = await request(app)
      .get(`/proyectos/${id}/artefactos`)
      .set('Authorization', ajeno.auth);
    expect(ajena.status).toBe(404);
  });
});
