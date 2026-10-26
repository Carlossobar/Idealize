import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  setRunStatus,
} from '@idealize/db';
import type { GateRequest } from '@idealize/graph';
import type { CopilotInput, CopilotReply, PlatformUser, ProjectSummary } from '@idealize/schemas';
import { InMemoryRunQueue, createApp, signSession } from '../src/index.js';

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

const RESPUESTA: CopilotReply = {
  answer: 'Falta un índice en pedido (fecha, estado).',
  suggestion: {
    kind: 'cambio',
    title: 'Índice en pedido (fecha, estado)',
    detail: 'Acelera el resumen mensual de RRHH.',
    changeRequest: 'Agrega un índice en pedido sobre (fecha, estado).',
  },
  followUps: ['¿Y en colaborador?'],
};

/** Doble del copiloto: anota con qué contexto se le preguntó. */
class CopilotoDoble {
  recibido: CopilotInput[] = [];
  falla = false;

  async ask(input: CopilotInput): Promise<CopilotReply> {
    this.recibido.push(input);
    if (this.falla) throw new Error('el modelo no respondió');
    return RESPUESTA;
  }
}

describe.skipIf(!DATABASE_URL)('copiloto del proyecto', () => {
  let pool: Pool;
  let app: Express;
  let copiloto: CopilotoDoble;
  const gates = new Map<string, GateRequest>();

  let dueno: PlatformUser;
  let viewer: PlatformUser;
  let extrano: PlatformUser;

  const como = (usuario: PlatformUser) => ({
    Authorization: `Bearer ${signSession({ sub: usuario.id, email: usuario.email, via: 'local' }, SECRET)}`,
  });

  const nuevoUsuario = (nombre: string) =>
    createUser(pool, {
      email: `${nombre}-${randomUUID().slice(0, 8)}@uai.cl`,
      displayName: nombre,
      passwordHash: 'hash',
    });

  async function proyecto(): Promise<ProjectSummary> {
    const p = await createProject(pool, {
      title: 'Pedidos de colaciones',
      rawIdea: 'El casino no sabe cuántas porciones preparar.',
      ownerId: dueno.id,
    });
    await addMember(pool, {
      projectId: p.id,
      userId: viewer.id,
      role: 'viewer',
      invitedBy: dueno.id,
    });
    return p;
  }

  const preguntar = (p: ProjectSummary, usuario: PlatformUser, cuerpo: object) =>
    request(app).post(`/proyectos/${p.id}/copiloto`).set(como(usuario)).send(cuerpo);

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    dueno = await nuevoUsuario('dueno');
    viewer = await nuevoUsuario('viewer');
    extrano = await nuevoUsuario('extrano');
  });

  beforeEach(() => {
    copiloto = new CopilotoDoble();
    gates.clear();
    app = createApp({
      pool,
      sessionSecret: SECRET,
      runs: { queue: new InMemoryRunQueue(), readPendingGate: async (id) => gates.get(id) ?? null },
      copilot: copiloto,
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('guarda la pregunta y la respuesta, y las devuelve en el historial', async () => {
    const p = await proyecto();
    const r = await preguntar(p, dueno, { message: '¿Falta un índice?', stage: 'data-model' });

    expect(r.status).toBe(201);
    expect(r.body.question).toMatchObject({
      role: 'user',
      content: '¿Falta un índice?',
      authorId: dueno.id,
    });
    expect(r.body.reply).toMatchObject({
      role: 'assistant',
      authorId: null,
      content: RESPUESTA.answer,
      suggestion: RESPUESTA.suggestion,
      followUps: RESPUESTA.followUps,
      stage: 'data-model',
    });

    const historial = await request(app).get(`/proyectos/${p.id}/copiloto`).set(como(dueno));
    expect(historial.status).toBe(200);
    expect(historial.body.messages.map((m: { role: string }) => m.role)).toEqual([
      'user',
      'assistant',
    ]);
  });

  it('manda al copiloto la idea, lo conversado y la propuesta en revisión de esa etapa', async () => {
    const p = await proyecto();
    await preguntar(p, dueno, { message: 'Primera pregunta', stage: null });

    const corrida = await request(app).post(`/proyectos/${p.id}/corridas`).set(como(dueno));
    await setRunStatus(pool, corrida.body.id, 'waiting');
    gates.set(corrida.body.id, {
      type: 'approve-stage',
      stage: 'data-model',
      candidate: { entities: ['pedido'] },
      warnings: [],
    });

    await preguntar(p, dueno, { message: '¿Y el modelo?', stage: null });
    const entrada = copiloto.recibido.at(-1)!;

    expect(entrada.project.rawIdea).toMatch(/casino/);
    // Sin etapa elegida, se habla de la que espera revisión.
    expect(entrada.stage).toBe('data-model');
    expect(entrada.candidate).toEqual({ entities: ['pedido'] });
    expect(entrada.history.map((t) => t.content)).toEqual(['Primera pregunta', RESPUESTA.answer]);
    expect(entrada.question).toBe('¿Y el modelo?');
  });

  it('no manda la propuesta de otra etapa', async () => {
    const p = await proyecto();
    const corrida = await request(app).post(`/proyectos/${p.id}/corridas`).set(como(dueno));
    await setRunStatus(pool, corrida.body.id, 'waiting');
    gates.set(corrida.body.id, {
      type: 'approve-stage',
      stage: 'data-model',
      candidate: { x: 1 },
      warnings: [],
    });

    await preguntar(p, dueno, { message: '¿Y la API?', stage: 'api-design' });
    expect(copiloto.recibido.at(-1)!.candidate).toBeNull();
  });

  it('quien solo lee también puede preguntar', async () => {
    const p = await proyecto();
    expect((await preguntar(p, viewer, { message: 'Hola', stage: null })).status).toBe(201);
  });

  it('a quien no participa le responde 404, igual que el resto del proyecto', async () => {
    const p = await proyecto();
    expect((await preguntar(p, extrano, { message: 'Hola', stage: null })).status).toBe(404);
    expect((await request(app).get(`/proyectos/${p.id}/copiloto`).set(como(extrano))).status).toBe(
      404,
    );
    expect(copiloto.recibido).toHaveLength(0);
  });

  it('rechaza una pregunta vacía o una etapa inexistente', async () => {
    const p = await proyecto();
    expect((await preguntar(p, dueno, { message: '   ', stage: null })).status).toBe(400);
    expect((await preguntar(p, dueno, { message: 'Hola', stage: 'inventada' })).status).toBe(400);
  });

  it('si el modelo falla responde 502 y la pregunta queda guardada', async () => {
    const p = await proyecto();
    copiloto.falla = true;
    const r = await preguntar(p, dueno, { message: '¿Me respondes?', stage: null });

    expect(r.status).toBe(502);
    expect(r.body.error).toBe('COPILOTO_NO_DISPONIBLE');
    const historial = await request(app).get(`/proyectos/${p.id}/copiloto`).set(como(dueno));
    expect(historial.body.messages).toHaveLength(1);
  });

  it('sin copiloto configurado, preguntar responde 503', async () => {
    const p = await proyecto();
    const sinCopiloto = createApp({ pool, sessionSecret: SECRET });
    const r = await request(sinCopiloto)
      .post(`/proyectos/${p.id}/copiloto`)
      .set(como(dueno))
      .send({ message: 'Hola', stage: null });
    expect(r.status).toBe(503);
  });
});
