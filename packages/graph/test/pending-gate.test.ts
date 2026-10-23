import { describe, expect, it } from 'vitest';
import { createInitialProjectState, gateRequest } from './helpers.js';
import {
  Command,
  MemorySaver,
  buildIdealizeGraph,
  readPendingGate,
  readRunProgress,
} from '../src/index.js';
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

describe('readRunProgress', () => {
  /** Ejecución que se queda esperando en el paso indicado hasta que el test la suelta. */
  class EjecucionEnPausa extends FakeExecution {
    soltar: () => void = () => undefined;
    llego: Promise<void>;
    private avisar: () => void = () => undefined;

    constructor(private readonly pausaEn: 'specialist' | 'validate') {
      super();
      this.llego = new Promise((resolve) => (this.avisar = resolve));
    }

    private pausa(): Promise<void> {
      this.avisar();
      return new Promise((resolve) => (this.soltar = resolve));
    }

    override async runSpecialist(input: Parameters<FakeExecution['runSpecialist']>[0]) {
      if (this.pausaEn === 'specialist') await this.pausa();
      return super.runSpecialist(input);
    }

    override async validate(input: Parameters<FakeExecution['validate']>[0]) {
      if (this.pausaEn === 'validate') await this.pausa();
      return super.validate(input);
    }
  }

  it('sin estado todavía, no hay progreso que mostrar', async () => {
    const ctx = setup();
    expect(await readRunProgress(ctx.checkpointer, RUN_ID)).toBeNull();
  });

  it('mientras validan, la etapa está en el paso de los validadores', async () => {
    const ejecucion = new EjecucionEnPausa('validate');
    const ctx = setup(ejecucion);
    const corrida = ctx.start();
    await ejecucion.llego;

    expect(await readRunProgress(ctx.checkpointer, RUN_ID)).toEqual({
      stage: 'problem-definition',
      step: 'validating',
      attempt: 1,
    });
    ejecucion.soltar();
    await corrida;
  });

  it('mientras el especialista redacta, la etapa está en su paso', async () => {
    const ejecucion = new EjecucionEnPausa('specialist');
    const ctx = setup(ejecucion);
    const corrida = ctx.start();
    await ejecucion.llego;

    expect(await readRunProgress(ctx.checkpointer, RUN_ID)).toEqual({
      stage: 'problem-definition',
      step: 'specialist',
      attempt: 1,
    });
    ejecucion.soltar();
    await corrida;
  });

  it('detenida en un gate, queda entre una etapa y la siguiente', async () => {
    const ctx = setup();
    await ctx.start();
    expect(await readRunProgress(ctx.checkpointer, RUN_ID)).toMatchObject({ step: 'between' });
  });
});
