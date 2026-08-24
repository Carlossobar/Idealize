import { afterAll, describe, expect, it } from 'vitest';
import { Command, PostgresSaver, buildIdealizeGraph } from '../src/index.js';
import type { GateDecision, GateRequest } from '../src/index.js';
import { INTERRUPT, createInitialProjectState, isInterrupted } from './helpers.js';
import { FakeExecution } from './fake-execution.js';

/**
 * DoD de ID-12: una corrida se interrumpe, el proceso se reinicia y la corrida
 * se reanuda sin perder estado.
 *
 * El reinicio del proceso se simula de la forma más fuerte que permite un test
 * en proceso: se descarta el grafo, el checkpointer y su pool de conexiones, y
 * se construye todo de cero contra la misma base. Nada del estado sobrevive en
 * memoria; si la reanudación funciona, es porque el checkpoint está en Postgres.
 *
 * Necesita la base de `docker compose up -d db`. Sin DATABASE_URL, se omite.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const savers: PostgresSaver[] = [];

afterAll(async () => {
  await Promise.all(savers.map((saver) => saver.end()));
});

async function freshGraph(threadId: string) {
  // Cada llamada crea su propio pool: es el equivalente a arrancar el proceso.
  const saver = PostgresSaver.fromConnString(DATABASE_URL!);
  await saver.setup();
  savers.push(saver);

  return {
    graph: buildIdealizeGraph({
      execution: new FakeExecution(),
      checkpointer: saver,
      now: () => '2026-08-23T12:00:00.000Z',
    }),
    config: { configurable: { thread_id: threadId } },
  };
}

describe.skipIf(!DATABASE_URL)('reanudación tras reinicio del proceso', () => {
  const USER_ID = '33333333-3333-4333-8333-333333333333';
  const approve: GateDecision = { type: 'approve', by: USER_ID };

  it('reanuda la corrida donde quedó, con un grafo y un pool nuevos', async () => {
    const runId = crypto.randomUUID();
    const initial = createInitialProjectState({
      projectId: crypto.randomUUID(),
      runId,
      title: 'Rotación de soporte',
      rawIdea: 'Organizar los turnos de soporte del equipo',
      createdBy: USER_ID,
      now: '2026-08-23T12:00:00.000Z',
    });

    // --- Proceso 1: arranca la corrida y se detiene en el primer gate. ---
    const first = await freshGraph(runId);
    const paused = await first.graph.invoke(initial, first.config);
    if (!isInterrupted<GateRequest>(paused)) {
      throw new Error('Se esperaba que la corrida se detuviera en el primer gate');
    }
    expect(paused[INTERRUPT][0]!.value.stage).toBe('problem-definition');

    // --- Proceso 2: todo nuevo, solo comparte la base. ---
    const second = await freshGraph(runId);

    const recovered = await second.graph.getState(second.config);
    expect(recovered.values.meta.runId).toBe(runId);
    expect(recovered.values.meta.rawIdea).toBe(initial.meta.rawIdea);
    expect(recovered.values.stages['problem-definition'].status).toBe('awaiting-approval');
    // El candidato pendiente sobrevivió: está en el checkpoint, no en memoria.
    expect(recovered.values.candidate).toEqual({
      stage: 'problem-definition',
      contenido: 'salida de problem-definition',
    });
    expect(recovered.next).toEqual(['gate']);

    // Y se puede aprobar desde el proceso nuevo.
    const resumed = await second.graph.invoke(new Command({ resume: approve }), second.config);
    const after = await second.graph.getState(second.config);
    expect(after.values.stages['problem-definition'].status).toBe('approved');
    expect(after.values.discovery.provenance.producedBy).toBe('A1_DISCOVERY');
    if (!isInterrupted<GateRequest>(resumed)) {
      throw new Error('Se esperaba que la corrida se detuviera en el gate siguiente');
    }
    expect(resumed[INTERRUPT][0]!.value.stage).toBe('target-users');
  });

  it('mantiene aisladas dos corridas distintas en la misma base', async () => {
    const runA = crypto.randomUUID();
    const runB = crypto.randomUUID();

    for (const [runId, title] of [
      [runA, 'Proyecto A'],
      [runB, 'Proyecto B'],
    ] as const) {
      const ctx = await freshGraph(runId);
      await ctx.graph.invoke(
        createInitialProjectState({
          projectId: crypto.randomUUID(),
          runId,
          title,
          rawIdea: `Idea de ${title}`,
          createdBy: USER_ID,
          now: '2026-08-23T12:00:00.000Z',
        }),
        ctx.config,
      );
    }

    const a = await freshGraph(runA);
    const b = await freshGraph(runB);
    expect((await a.graph.getState(a.config)).values.meta.title).toBe('Proyecto A');
    expect((await b.graph.getState(b.config)).values.meta.title).toBe('Proyecto B');
  });
});
