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
  listDecisions,
  loadMigrations,
  migrateUp,
  recordAudit,
  setRunStatus,
} from '@idealize/db';
import type { GateRequest } from '@idealize/graph';
import type { PlatformUser, ProjectSummary } from '@idealize/schemas';
import { InMemoryRunQueue, createApp, signSession } from '../src/index.js';

/**
 * Ejecución de etapas (ID-174) contra Postgres de verdad.
 *
 * El worker todavía no existe (ID-155), así que los tests hacen su parte: lo
 * que encola la API queda en una cola en memoria, y "detener la corrida en un
 * gate" es marcarla `waiting` y fijar lo que el checkpointer devolvería.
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

const preguntaBloqueante = {
  id: 'multi-organizacion',
  stage: 'problem-definition' as const,
  question: '¿Varias organizaciones comparten la misma base de datos?',
  severity: 'blocking' as const,
  rationale: 'Cambia la clave primaria de todas las entidades',
  suggestedAnswers: ['Una sola', 'Varias'],
  fallbackAssumption: null,
  answer: null,
  answeredBy: null,
  answeredAt: null,
};

const pideRespuestas: GateRequest = {
  type: 'answer-blockers',
  stage: 'problem-definition',
  questions: [preguntaBloqueante],
};

const pideAprobacion: GateRequest = {
  type: 'approve-stage',
  stage: 'problem-definition',
  candidate: { contenido: 'propuesta del especialista' },
  warnings: [],
};

describe.skipIf(!DATABASE_URL)('ejecución de etapas', () => {
  let pool: Pool;
  let app: Express;
  let cola: InMemoryRunQueue;
  /** Lo que el checkpointer "tiene" por corrida. */
  const gates = new Map<string, GateRequest>();

  let dueno: PlatformUser;
  let editor: PlatformUser;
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

  /** Proyecto nuevo con su equipo: cada test necesita el suyo, porque solo cabe una corrida viva. */
  async function proyectoConEquipo(): Promise<ProjectSummary> {
    const proyecto = await createProject(pool, {
      title: 'Rotación de soporte',
      rawIdea: 'Organizar los turnos del equipo',
      ownerId: dueno.id,
    });
    await addMember(pool, {
      projectId: proyecto.id,
      userId: editor.id,
      role: 'editor',
      invitedBy: dueno.id,
    });
    await addMember(pool, {
      projectId: proyecto.id,
      userId: viewer.id,
      role: 'viewer',
      invitedBy: dueno.id,
    });
    return proyecto;
  }

  /** Lanza una corrida y la deja detenida en `gate`, como lo haría el worker. */
  async function corridaEnGate(proyecto: ProjectSummary, gate: GateRequest): Promise<string> {
    const respuesta = await request(app)
      .post(`/proyectos/${proyecto.id}/corridas`)
      .set(como(editor));
    const runId = respuesta.body.id as string;
    await setRunStatus(pool, runId, 'waiting');
    gates.set(runId, gate);
    return runId;
  }

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    dueno = await nuevoUsuario('dueno');
    editor = await nuevoUsuario('editor');
    viewer = await nuevoUsuario('viewer');
    extrano = await nuevoUsuario('extrano');
  });

  beforeEach(() => {
    cola = new InMemoryRunQueue();
    app = createApp({
      pool,
      sessionSecret: SECRET,
      runs: { queue: cola, readPendingGate: async (runId) => gates.get(runId) ?? null },
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  describe('matriz de autorización', () => {
    let proyecto: ProjectSummary;
    let runId: string;

    beforeEach(async () => {
      proyecto = await proyectoConEquipo();
      runId = await corridaEnGate(proyecto, pideAprobacion);
    });

    const rutas = (p: string, r: string) =>
      [
        ['post', `/proyectos/${p}/corridas`, {}],
        ['get', `/proyectos/${p}/corridas`, undefined],
        ['get', `/proyectos/${p}/corridas/${r}`, undefined],
        ['post', `/proyectos/${p}/corridas/${r}/respuestas`, { answers: { x: 'y' } }],
        ['post', `/proyectos/${p}/corridas/${r}/aprobacion`, { decision: 'approve' }],
      ] as const;

    it('sin sesión, las cinco rutas responden 401', async () => {
      for (const [metodo, ruta, cuerpo] of rutas(proyecto.id, runId)) {
        const respuesta = await request(app)[metodo](ruta).send(cuerpo);
        expect(respuesta.status, `${metodo} ${ruta}`).toBe(401);
      }
    });

    it('un extraño recibe 404 en las cinco, igual que ante un proyecto inexistente', async () => {
      for (const [metodo, ruta, cuerpo] of rutas(proyecto.id, runId)) {
        const respuesta = await request(app)[metodo](ruta).set(como(extrano)).send(cuerpo);
        expect(respuesta.status, `${metodo} ${ruta}`).toBe(404);
      }
      const inventado = await request(app)
        .get(`/proyectos/${randomUUID()}/corridas`)
        .set(como(extrano));
      expect(inventado.status).toBe(404);
    });

    it('el viewer puede mirar, pero no lanzar ni decidir: 403', async () => {
      const [lanzar, listar, leer, responder, aprobar] = rutas(proyecto.id, runId);
      for (const [metodo, ruta, cuerpo] of [lanzar, responder, aprobar]) {
        const respuesta = await request(app)[metodo](ruta).set(como(viewer)).send(cuerpo);
        expect(respuesta.status, `${metodo} ${ruta}`).toBe(403);
      }
      for (const [metodo, ruta] of [listar, leer]) {
        const respuesta = await request(app)[metodo](ruta).set(como(viewer));
        expect(respuesta.status, `${metodo} ${ruta}`).toBe(200);
      }
    });

    it('una corrida de otro proyecto no se alcanza a través del propio: 404', async () => {
      const otro = await proyectoConEquipo();
      const ajena = await corridaEnGate(otro, pideAprobacion);

      const respuesta = await request(app)
        .get(`/proyectos/${proyecto.id}/corridas/${ajena}`)
        .set(como(editor));
      expect(respuesta.status).toBe(404);

      const aprobar = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas/${ajena}/aprobacion`)
        .set(como(editor))
        .send({ decision: 'approve' });
      expect(aprobar.status).toBe(404);
    });
  });

  describe('lanzar una corrida', () => {
    it('la deja en cola y encola el comando de inicio', async () => {
      const proyecto = await proyectoConEquipo();
      const respuesta = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(editor));

      expect(respuesta.status).toBe(202);
      expect(respuesta.body).toMatchObject({
        projectId: proyecto.id,
        status: 'queued',
        startedBy: editor.id,
      });
      expect(cola.sent).toEqual([
        { type: 'start', runId: respuesta.body.id, projectId: proyecto.id },
      ]);
    });

    it('no permite dos corridas vivas en el mismo proyecto: 409', async () => {
      const proyecto = await proyectoConEquipo();
      await request(app).post(`/proyectos/${proyecto.id}/corridas`).set(como(editor));
      const segunda = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(dueno));

      expect(segunda.status).toBe(409);
      expect(cola.sent).toHaveLength(1);
    });

    it('si la cola falla, no queda una corrida encolada que nadie va a tomar', async () => {
      const proyecto = await proyectoConEquipo();
      const rota = createApp({
        pool,
        sessionSecret: SECRET,
        runs: {
          queue: { send: () => Promise.reject(new Error('cola caída')) },
          readPendingGate: async () => null,
        },
      });

      const fallida = await request(rota)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(editor));
      expect(fallida.status).toBe(500);

      const listado = await request(app)
        .get(`/proyectos/${proyecto.id}/corridas`)
        .set(como(viewer));
      expect(listado.body.runs).toEqual([]);
    });

    it('la lista solo trae corridas del proyecto', async () => {
      const proyecto = await proyectoConEquipo();
      const otro = await proyectoConEquipo();
      await request(app).post(`/proyectos/${otro.id}/corridas`).set(como(editor));

      const listado = await request(app)
        .get(`/proyectos/${proyecto.id}/corridas`)
        .set(como(viewer));
      expect(listado.body.runs).toEqual([]);
    });
  });

  describe('reanudar una corrida detenida', () => {
    const lanzarYDetener = async (minutos: number) => {
      const proyecto = await proyectoConEquipo();
      const lanzada = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(editor));
      await setRunStatus(pool, lanzada.body.id, 'running');
      // El trigger pisa updated_at: se fuerza el pasado sin él.
      await pool.query('ALTER TABLE runs DISABLE TRIGGER runs_updated_at');
      await pool.query(
        `UPDATE runs SET updated_at = now() - make_interval(mins => $2) WHERE id = $1`,
        [lanzada.body.id, minutos],
      );
      await pool.query('ALTER TABLE runs ENABLE TRIGGER runs_updated_at');
      return { proyecto, runId: lanzada.body.id as string };
    };
    const ruta = (proyectoId: string, runId: string) =>
      `/proyectos/${proyectoId}/corridas/${runId}/reanudacion`;

    it('la marca como detenida y la reanuda desde su último paso', async () => {
      const { proyecto, runId } = await lanzarYDetener(10);
      const detalle = await request(app)
        .get(`/proyectos/${proyecto.id}/corridas/${runId}`)
        .set(como(viewer));
      expect(detalle.body.stalled).toBe(true);

      cola.sent.length = 0;
      const respuesta = await request(app).post(ruta(proyecto.id, runId)).set(como(editor));
      expect(respuesta.status).toBe(202);
      expect(respuesta.body.status).toBe('queued');
      expect(cola.sent).toEqual([{ type: 'continue', runId, projectId: proyecto.id }]);
    });

    it('no reanuda una corrida que todavía avanza', async () => {
      const { proyecto, runId } = await lanzarYDetener(1);
      const respuesta = await request(app).post(ruta(proyecto.id, runId)).set(como(editor));
      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error).toBe('CORRIDA_NO_DETENIDA');
    });

    it('un lector no puede reanudarla', async () => {
      const { proyecto, runId } = await lanzarYDetener(10);
      const respuesta = await request(app).post(ruta(proyecto.id, runId)).set(como(viewer));
      expect(respuesta.status).toBe(403);
    });
  });

  describe('reintentar una corrida fallida', () => {
    const lanzarYFallar = async () => {
      const proyecto = await proyectoConEquipo();
      const lanzada = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(editor));
      const runId = lanzada.body.id as string;
      await setRunStatus(pool, runId, 'failed');
      await recordAudit(pool, {
        actorId: null,
        action: 'run.failed',
        entityType: 'run',
        entityId: runId,
        projectId: proyecto.id,
        detail: { command: 'resume', error: 'el proveedor no responde', stage: 'api-design' },
      });
      return { proyecto, runId };
    };
    const ruta = (proyectoId: string, runId: string) =>
      `/proyectos/${proyectoId}/corridas/${runId}/reanudacion`;

    it('el detalle dice por qué falló y en qué etapa', async () => {
      const { proyecto, runId } = await lanzarYFallar();
      const detalle = await request(app)
        .get(`/proyectos/${proyecto.id}/corridas/${runId}`)
        .set(como(viewer));
      expect(detalle.body.failure).toMatchObject({
        error: 'el proveedor no responde',
        stage: 'api-design',
      });
    });

    it('la devuelve a la cola para seguir desde su último paso', async () => {
      const { proyecto, runId } = await lanzarYFallar();
      cola.sent.length = 0;
      const respuesta = await request(app).post(ruta(proyecto.id, runId)).set(como(editor));
      expect(respuesta.status).toBe(202);
      expect(respuesta.body.status).toBe('queued');
      expect(cola.sent).toEqual([{ type: 'continue', runId, projectId: proyecto.id }]);
    });

    it('no reintenta una corrida que ya tiene otra posterior', async () => {
      const { proyecto, runId } = await lanzarYFallar();
      await request(app).post(`/proyectos/${proyecto.id}/corridas`).set(como(editor));
      const respuesta = await request(app).post(ruta(proyecto.id, runId)).set(como(editor));
      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error).toBe('CORRIDA_NO_REINTENTABLE');
    });
  });

  describe('ver qué espera el gate', () => {
    it('una corrida en cola no espera nada todavía', async () => {
      const proyecto = await proyectoConEquipo();
      const lanzada = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(editor));

      const respuesta = await request(app)
        .get(`/proyectos/${proyecto.id}/corridas/${lanzada.body.id}`)
        .set(como(viewer));
      expect(respuesta.status).toBe(200);
      expect(respuesta.body.pending).toBeNull();
    });

    it('una corrida en proceso dice en qué paso van los agentes', async () => {
      const proyecto = await proyectoConEquipo();
      const lanzada = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(editor));
      await setRunStatus(pool, lanzada.body.id, 'running');
      const progreso = { stage: 'data-model' as const, step: 'validating' as const, attempt: 1 };
      const conProgreso = createApp({
        pool,
        sessionSecret: SECRET,
        runs: { queue: cola, readPendingGate: async () => null, readProgress: async () => progreso },
      });

      const respuesta = await request(conProgreso)
        .get(`/proyectos/${proyecto.id}/corridas/${lanzada.body.id}`)
        .set(como(viewer));
      expect(respuesta.body.progress).toEqual(progreso);
      expect(respuesta.body.pending).toBeNull();
    });

    it('una corrida detenida muestra las preguntas pendientes', async () => {
      const proyecto = await proyectoConEquipo();
      const runId = await corridaEnGate(proyecto, pideRespuestas);

      const respuesta = await request(app)
        .get(`/proyectos/${proyecto.id}/corridas/${runId}`)
        .set(como(viewer));
      expect(respuesta.body.status).toBe('waiting');
      expect(respuesta.body.pending).toMatchObject({
        type: 'answer-blockers',
        questions: [{ id: 'multi-organizacion' }],
      });
    });
  });

  describe('responder preguntas bloqueantes', () => {
    let proyecto: ProjectSummary;
    let runId: string;
    const ruta = () => `/proyectos/${proyecto.id}/corridas/${runId}/respuestas`;

    beforeEach(async () => {
      proyecto = await proyectoConEquipo();
      runId = await corridaEnGate(proyecto, pideRespuestas);
      cola.sent.length = 0;
    });

    it('reanuda la corrida con las respuestas y con quién respondió según la sesión', async () => {
      const respuesta = await request(app)
        .post(ruta())
        .set(como(editor))
        // Un `by` en el cuerpo se ignora: quién decide sale de la sesión.
        .send({ answers: { 'multi-organizacion': 'Una sola' }, by: dueno.id });

      expect(respuesta.status).toBe(202);
      expect(respuesta.body.status).toBe('queued');
      expect(cola.sent).toEqual([
        {
          type: 'resume',
          runId,
          projectId: proyecto.id,
          decision: {
            type: 'answers',
            by: editor.id,
            answers: { 'multi-organizacion': 'Una sola' },
          },
        },
      ]);
    });

    it('rechaza respuestas a preguntas que el gate no hizo: 400', async () => {
      const respuesta = await request(app)
        .post(ruta())
        .set(como(editor))
        .send({ answers: { 'pregunta-inventada': 'algo' } });
      expect(respuesta.status).toBe(400);
      expect(cola.sent).toEqual([]);
    });

    it('rechaza un cuerpo sin respuestas: 400', async () => {
      const respuesta = await request(app).post(ruta()).set(como(editor)).send({ answers: {} });
      expect(respuesta.status).toBe(400);
    });

    it('no deja aprobar mientras el gate pide respuestas: 409', async () => {
      const respuesta = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas/${runId}/aprobacion`)
        .set(como(editor))
        .send({ decision: 'approve' });
      expect(respuesta.status).toBe(409);
      expect(cola.sent).toEqual([]);
    });

    it('la segunda respuesta al mismo gate llega tarde: 409', async () => {
      const cuerpo = { answers: { 'multi-organizacion': 'Una sola' } };
      await request(app).post(ruta()).set(como(editor)).send(cuerpo);
      const tarde = await request(app).post(ruta()).set(como(dueno)).send(cuerpo);

      expect(tarde.status).toBe(409);
      expect(cola.sent).toHaveLength(1);
    });
  });

  describe('aprobar o rechazar una etapa', () => {
    let proyecto: ProjectSummary;
    let runId: string;
    const ruta = () => `/proyectos/${proyecto.id}/corridas/${runId}/aprobacion`;

    beforeEach(async () => {
      proyecto = await proyectoConEquipo();
      runId = await corridaEnGate(proyecto, pideAprobacion);
      cola.sent.length = 0;
    });

    it('al aprobar, registra la decisión y reanuda el grafo', async () => {
      const respuesta = await request(app)
        .post(ruta())
        .set(como(editor))
        .send({ decision: 'approve', comment: 'Se ve bien' });

      expect(respuesta.status).toBe(202);
      expect(cola.sent[0]).toMatchObject({
        type: 'resume',
        decision: { type: 'approve', by: editor.id, comment: 'Se ve bien' },
      });

      const decisiones = await listDecisions(pool, proyecto.id);
      expect(decisiones).toEqual([
        expect.objectContaining({
          runId,
          stage: 'problem-definition',
          decision: 'approved',
          decidedBy: editor.id,
          comment: 'Se ve bien',
        }),
      ]);
    });

    it('al rechazar, exige motivos y los manda al especialista', async () => {
      const sinMotivo = await request(app)
        .post(ruta())
        .set(como(editor))
        .send({ decision: 'reject', notes: [] });
      expect(sinMotivo.status).toBe(400);

      const respuesta = await request(app)
        .post(ruta())
        .set(como(editor))
        .send({ decision: 'reject', notes: ['Falta el caso de turnos nocturnos'] });

      expect(respuesta.status).toBe(202);
      expect(cola.sent[0]).toMatchObject({
        decision: { type: 'reject', by: editor.id, notes: ['Falta el caso de turnos nocturnos'] },
      });
      expect(await listDecisions(pool, proyecto.id)).toEqual([
        expect.objectContaining({
          decision: 'rejected',
          rejectionNotes: ['Falta el caso de turnos nocturnos'],
        }),
      ]);
    });

    it('no acepta respuestas mientras el gate pide aprobación: 409', async () => {
      const respuesta = await request(app)
        .post(`/proyectos/${proyecto.id}/corridas/${runId}/respuestas`)
        .set(como(editor))
        .send({ answers: { 'multi-organizacion': 'Una sola' } });
      expect(respuesta.status).toBe(409);
    });

    it('dos aprobaciones simultáneas: una gana y la otra recibe 409', async () => {
      const [a, b] = await Promise.all([
        request(app).post(ruta()).set(como(editor)).send({ decision: 'approve' }),
        request(app).post(ruta()).set(como(dueno)).send({ decision: 'approve' }),
      ]);

      expect([a.status, b.status].sort()).toEqual([202, 409]);
      expect(cola.sent).toHaveLength(1);
      expect(await listDecisions(pool, proyecto.id)).toHaveLength(1);
    });
  });

  describe('sin la cola configurada', () => {
    it('responde 503, pero solo después de verificar identidad y rol', async () => {
      const proyecto = await proyectoConEquipo();
      const sinCola = createApp({ pool, sessionSecret: SECRET });

      const anonimo = await request(sinCola).post(`/proyectos/${proyecto.id}/corridas`);
      expect(anonimo.status).toBe(401);

      const extranoRes = await request(sinCola)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(extrano));
      expect(extranoRes.status).toBe(404);

      const editorRes = await request(sinCola)
        .post(`/proyectos/${proyecto.id}/corridas`)
        .set(como(editor));
      expect(editorRes.status).toBe(503);
    });
  });
});
