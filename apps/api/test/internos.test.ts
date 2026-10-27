import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Pool } from '@idealize/db';
import { InMemoryRunQueue, createApp } from '../src/index.js';
import { CONTINUATION_HEADER, signContinuation } from '../src/runs/continuation.js';

const SECRET = 'un-secreto-de-sesion-de-prueba-bastante-largo';
const RUN_ID = '22222222-2222-4222-8222-222222222222';
const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const continuar = { type: 'continue', runId: RUN_ID, projectId: PROJECT_ID };

function armar() {
  const cola = new InMemoryRunQueue();
  // Las rutas internas no tocan la base.
  const app = createApp({
    pool: {} as Pool,
    sessionSecret: SECRET,
    runs: { queue: cola, readPendingGate: async () => null },
  });
  return { app, cola };
}

describe('continuación interna de corridas', () => {
  it('con la firma de la corrida, encola el paso siguiente', async () => {
    const { app, cola } = armar();
    const respuesta = await request(app)
      .post('/internos/corridas/continuar')
      .set(CONTINUATION_HEADER, signContinuation(SECRET, RUN_ID))
      .send(continuar);

    expect(respuesta.status).toBe(202);
    expect(cola.sent).toEqual([continuar]);
  });

  it('sin firma, con otra, o con la de otra corrida, no encola nada', async () => {
    const { app, cola } = armar();
    const otraCorrida = signContinuation(SECRET, '33333333-3333-4333-8333-333333333333');
    for (const firma of [
      undefined,
      'cualquier-cosa',
      otraCorrida,
      signContinuation('otro-secreto', RUN_ID),
    ]) {
      const peticion = request(app).post('/internos/corridas/continuar');
      const respuesta = await (firma ? peticion.set(CONTINUATION_HEADER, firma) : peticion).send(
        continuar,
      );
      expect(respuesta.status).toBe(401);
    }
    expect(cola.sent).toEqual([]);
  });

  it('solo acepta comandos continue', async () => {
    const { app, cola } = armar();
    const respuesta = await request(app)
      .post('/internos/corridas/continuar')
      .set(CONTINUATION_HEADER, signContinuation(SECRET, RUN_ID))
      .send({ ...continuar, type: 'start' });
    expect(respuesta.status).toBe(400);
    expect(cola.sent).toEqual([]);
  });
});
