import { describe, expect, it } from 'vitest';
import { createInitialProjectState, gateRequest } from './helpers.js';
import { Command, MemorySaver, buildIdealizeGraph, readPendingGate } from '../src/index.js';
import type { GateRequest } from '../src/index.js';
import { FakeExecution, blockingQuestion } from './fake-execution.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const RUN_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';

function setup(execution = new FakeExecution()) {
  const checkpointer = new MemorySaver();
  const graph = buildIdealizeGraph({
    execution,
    checkpointer,
    now: () => '2026-10-13T12:00:00.000Z',
  });
  const config = { configurable: { thread_id: RUN_ID } };
  const start = () =>
    graph.invoke(
      createInitialProjectState({
        projectId: PROJECT_ID,
        runId: RUN_ID,
        title: 'Rotación de soporte',
        rawIdea: 'Organizar los turnos de soporte del equipo',
        createdBy: USER_ID,
        now: '2026-10-13T12:00:00.000Z',
      }),
      config,
    );
  return { checkpointer, graph, config, start };
}

describe('readPendingGate', () => {
  it('devuelve la misma petición con la que se detuvo el grafo', async () => {
    const ctx = setup();
    const emitida = gateRequest<GateRequest>(await ctx.start());

    const leida = await readPendingGate(ctx.checkpointer, RUN_ID);
    expect(leida).toEqual(emitida);
    expect(leida?.type).toBe('approve-stage');
  });

  it('distingue un gate que pide respuestas', async () => {
    const ctx = setup(
      new FakeExecution().scriptVerdict('problem-definition', {
        passed: false,
        openQuestions: [blockingQuestion('problem-definition')],
      }),
    );
    await ctx.start();

    const leida = await readPendingGate(ctx.checkpointer, RUN_ID);
    expect(leida?.type).toBe('answer-blockers');
    expect(leida?.type === 'answer-blockers' && leida.questions.map((q) => q.id)).toEqual([
      'multi-organizacion',
    ]);
  });

  it('sigue el avance: tras aprobar, muestra el gate de la etapa siguiente', async () => {
    const ctx = setup();
    await ctx.start();
    await ctx.graph.invoke(new Command({ resume: { type: 'approve', by: USER_ID } }), ctx.config);

    expect((await readPendingGate(ctx.checkpointer, RUN_ID))?.stage).toBe('target-users');
  });

  it('devuelve null para una corrida que no existe', async () => {
    const ctx = setup();
    expect(await readPendingGate(ctx.checkpointer, 'corrida-inexistente')).toBeNull();
  });

  it('no ejecuta agentes al leer', async () => {
    const execution = new FakeExecution();
    const ctx = setup(execution);
    await ctx.start();
    const llamadas = execution.specialistCalls.length;

    await readPendingGate(ctx.checkpointer, RUN_ID);
    expect(execution.specialistCalls).toHaveLength(llamadas);
  });
});
