import { beforeEach, describe, expect, it } from 'vitest';
import { createInitialProjectState, gateRequest, isInterrupted } from './helpers.js';
import { Command, MemorySaver, buildIdealizeGraph } from '../src/index.js';
import type { GateDecision, GateRequest } from '../src/index.js';
import type { StageRecord, StateEvent } from '@idealize/schemas';
import { FakeExecution, blockingQuestion, finding } from './fake-execution.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const RUN_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';

function initialState() {
  return createInitialProjectState({
    projectId: PROJECT_ID,
    runId: RUN_ID,
    title: 'Rotación de soporte',
    rawIdea: 'Organizar los turnos de soporte del equipo',
    createdBy: USER_ID,
    now: '2026-08-23T12:00:00.000Z',
  });
}

function setup(execution = new FakeExecution()) {
  const graph = buildIdealizeGraph({
    execution,
    checkpointer: new MemorySaver(),
    now: () => '2026-08-23T12:00:00.000Z',
  });
  const config = { configurable: { thread_id: RUN_ID } };
  return { graph, config, execution };
}

const interruptOf = (values: unknown): GateRequest => gateRequest<GateRequest>(values);

const approve: GateDecision = { type: 'approve', by: USER_ID };

describe('gate humano', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it('se detiene en el gate de la primera etapa en vez de correr hasta el final', async () => {
    const values = await ctx.graph.invoke(initialState(), ctx.config);
    const request = interruptOf(values);
    expect(request.type).toBe('approve-stage');
    expect(request.stage).toBe('problem-definition');
  });

  it('presenta el candidato del especialista para que el humano lo revise', async () => {
    const values = await ctx.graph.invoke(initialState(), ctx.config);
    const request = interruptOf(values);
    expect(request.type === 'approve-stage' && request.candidate).toEqual({
      stage: 'problem-definition',
      contenido: 'salida de problem-definition',
    });
  });

  it('al aprobar, escribe la sección con su procedencia y avanza de etapa', async () => {
    await ctx.graph.invoke(initialState(), ctx.config);
    const values = await ctx.graph.invoke(new Command({ resume: approve }), ctx.config);

    const snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.values.discovery.provenance.producedBy).toBe('A1_DISCOVERY');
    expect(snapshot.values.discovery.provenance.editedByHuman).toBe(false);
    expect(snapshot.values.stages['problem-definition'].status).toBe('approved');
    expect(snapshot.values.stages['problem-definition'].approval.approvedBy).toBe(USER_ID);
    // Se detiene otra vez, ahora en el gate de la etapa siguiente.
    expect(interruptOf(values).stage).toBe('target-users');
  });

  it('registra la edición manual del humano en la procedencia', async () => {
    await ctx.graph.invoke(initialState(), ctx.config);
    const edited = { stage: 'problem-definition', contenido: 'texto corregido a mano' };
    await ctx.graph.invoke(
      new Command({ resume: { type: 'approve', by: USER_ID, edited } satisfies GateDecision }),
      ctx.config,
    );

    const snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.values.discovery.value).toEqual(edited);
    expect(snapshot.values.discovery.provenance.editedByHuman).toBe(true);
    expect(snapshot.values.discovery.provenance.editedBy).toBe(USER_ID);
  });

  it('al rechazar, devuelve la etapa al especialista con los comentarios', async () => {
    await ctx.graph.invoke(initialState(), ctx.config);
    await ctx.graph.invoke(
      new Command({
        resume: {
          type: 'reject',
          by: USER_ID,
          notes: ['Falta la métrica de éxito'],
        } satisfies GateDecision,
      }),
      ctx.config,
    );

    const snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.values.discovery).toBeNull();
    // El especialista corrió de nuevo, con la nota del humano en la mano.
    expect(ctx.execution.specialistCalls).toHaveLength(2);
    expect(snapshot.values.stages['problem-definition'].rejectionNotes).toEqual([
      'Falta la métrica de éxito',
    ]);
  });
});

describe('preguntas bloqueantes', () => {
  it('detiene la corrida pidiendo respuestas en vez de aprobar la etapa', async () => {
    const execution = new FakeExecution().scriptVerdict('problem-definition', {
      passed: false,
      openQuestions: [blockingQuestion('problem-definition')],
    });
    const ctx = setup(execution);

    const request = interruptOf(await ctx.graph.invoke(initialState(), ctx.config));
    expect(request.type).toBe('answer-blockers');
    expect(request.type === 'answer-blockers' && request.questions).toHaveLength(1);
  });

  it('tras responder, vuelve a correr el especialista con la respuesta en el estado', async () => {
    const execution = new FakeExecution().scriptVerdict('problem-definition', {
      passed: false,
      openQuestions: [blockingQuestion('problem-definition')],
    });
    const ctx = setup(execution);

    await ctx.graph.invoke(initialState(), ctx.config);
    await ctx.graph.invoke(
      new Command({
        resume: {
          type: 'answers',
          by: USER_ID,
          answers: { 'multi-organizacion': 'Una sola organización' },
        } satisfies GateDecision,
      }),
      ctx.config,
    );

    const snapshot = await ctx.graph.getState(ctx.config);
    const question = snapshot.values.openQuestions[0];
    expect(question.answer).toBe('Una sola organización');
    expect(question.answeredBy).toBe(USER_ID);
    expect(ctx.execution.specialistCalls).toHaveLength(2);
  });

  it('rechaza una aprobación mientras queden bloqueantes sin responder', async () => {
    const execution = new FakeExecution().scriptVerdict('problem-definition', {
      passed: false,
      openQuestions: [blockingQuestion('problem-definition')],
    });
    const ctx = setup(execution);

    await ctx.graph.invoke(initialState(), ctx.config);
    await expect(ctx.graph.invoke(new Command({ resume: approve }), ctx.config)).rejects.toThrow(
      /bloqueante/,
    );
  });

  it('una pregunta diferible no detiene el avance', async () => {
    const deferrable = {
      ...blockingQuestion('problem-definition'),
      severity: 'deferrable' as const,
    };
    const execution = new FakeExecution().scriptVerdict('problem-definition', {
      passed: true,
      openQuestions: [deferrable],
    });
    const ctx = setup(execution);

    expect(interruptOf(await ctx.graph.invoke(initialState(), ctx.config)).type).toBe(
      'approve-stage',
    );
  });
});

describe('ciclo especialista→validador', () => {
  it('reintenta cuando el validador falla, sin molestar al humano', async () => {
    const execution = new FakeExecution()
      .scriptVerdict('problem-definition', { passed: false, findings: [finding()] })
      .scriptVerdict('problem-definition', { passed: true });
    const ctx = setup(execution);

    const request = interruptOf(await ctx.graph.invoke(initialState(), ctx.config));
    expect(ctx.execution.specialistCalls).toHaveLength(2);
    expect(request.type).toBe('approve-stage');
  });

  it('escala al humano tras dos ciclos fallidos en vez de quemar tokens', async () => {
    const execution = new FakeExecution()
      .scriptVerdict('problem-definition', { passed: false, findings: [finding()] })
      .scriptVerdict('problem-definition', { passed: false, findings: [finding()] })
      .scriptVerdict('problem-definition', { passed: false, findings: [finding()] });
    const ctx = setup(execution);

    const values = await ctx.graph.invoke(initialState(), ctx.config);
    expect(ctx.execution.specialistCalls).toHaveLength(2);

    const request = interruptOf(values);
    expect(request.type).toBe('approve-stage');
    // Los hallazgos que no se pudieron resolver viajan como advertencias al gate.
    expect(request.type === 'approve-stage' && request.warnings).toHaveLength(1);
  });
});

describe('recorrido completo', () => {
  it('llega a END tras aprobar las nueve etapas', async () => {
    const ctx = setup();
    let values = await ctx.graph.invoke(initialState(), ctx.config);

    const stagesSeen: string[] = [];
    for (let i = 0; i < 9 && isInterrupted<GateRequest>(values); i += 1) {
      stagesSeen.push(interruptOf(values).stage);
      values = await ctx.graph.invoke(new Command({ resume: approve }), ctx.config);
    }

    expect(stagesSeen).toEqual([
      'problem-definition',
      'target-users',
      'mvp-scope',
      'data-model',
      'api-design',
      'frontend-design',
      'architecture',
      'unit-tests',
      'final-review',
    ]);

    const snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.next).toEqual([]);
    const stages = Object.values(snapshot.values.stages) as StageRecord[];
    expect(stages.every((stage) => stage.status === 'approved')).toBe(true);
  });

  it('A1 corre una sola vez para sus tres etapas y no se le vuelve a pagar', async () => {
    const ctx = setup();
    let values = await ctx.graph.invoke(initialState(), ctx.config);
    for (let i = 0; i < 3 && isInterrupted<GateRequest>(values); i += 1) {
      values = await ctx.graph.invoke(new Command({ resume: approve }), ctx.config);
    }

    const discoveryCalls = ctx.execution.specialistCalls.filter((call) =>
      ['problem-definition', 'target-users', 'mvp-scope'].includes(call.stage),
    );
    expect(discoveryCalls).toHaveLength(1);
  });

  it('tampoco vuelve a validar el discovery en las etapas 2 y 3', async () => {
    const ctx = setup();
    let values = await ctx.graph.invoke(initialState(), ctx.config);
    for (let i = 0; i < 3 && isInterrupted<GateRequest>(values); i += 1) {
      values = await ctx.graph.invoke(new Command({ resume: approve }), ctx.config);
    }

    expect(ctx.execution.validateCalls).toEqual(['problem-definition', 'data-model']);
    expect(interruptOf(values).stage).toBe('data-model');
  });

  it('al rechazar la etapa 2, A1 vuelve a correr con las notas y se valida', async () => {
    const ctx = setup();
    await ctx.graph.invoke(initialState(), ctx.config);
    await ctx.graph.invoke(new Command({ resume: approve }), ctx.config);
    const values = await ctx.graph.invoke(
      new Command({
        resume: {
          type: 'reject',
          by: USER_ID,
          notes: ['Falta la persona del supervisor'],
        } satisfies GateDecision,
      }),
      ctx.config,
    );

    expect(ctx.execution.specialistCalls).toEqual([
      { stage: 'problem-definition', attempt: 1 },
      { stage: 'target-users', attempt: 1 },
    ]);
    expect(ctx.execution.validateCalls).toEqual(['problem-definition', 'target-users']);
    expect(interruptOf(values)).toMatchObject({ type: 'approve-stage', stage: 'target-users' });
  });

  it('el historial deja la traza de quién aprobó cada etapa', async () => {
    const ctx = setup();
    await ctx.graph.invoke(initialState(), ctx.config);
    await ctx.graph.invoke(new Command({ resume: approve }), ctx.config);

    const snapshot = await ctx.graph.getState(ctx.config);
    const history = snapshot.values.history as StateEvent[];
    const approvals = history.filter((entry) => entry.action === 'human-approved');
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.actor).toBe(USER_ID);
  });
});

describe('ejecución por pasos', () => {
  const PASOS = { interruptAfter: ['specialist', 'validate'] as ('specialist' | 'validate')[] };

  it('pausa tras cada paso con modelo sin confundirse con un gate, y sigue desde ahí', async () => {
    const ctx = setup();
    await ctx.graph.invoke(initialState(), { ...ctx.config, ...PASOS });

    let snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.next).toEqual(['validate']);
    expect(snapshot.tasks.every((tarea) => tarea.interrupts.length === 0)).toBe(true);
    expect(ctx.execution.validateCalls).toEqual([]);

    await ctx.graph.invoke(null, { ...ctx.config, ...PASOS });
    snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.next).toEqual(['gate']);
    expect(ctx.execution.validateCalls).toEqual(['problem-definition']);

    // Del validador al gate no hay modelo: el siguiente paso llega al gate de verdad.
    const values = await ctx.graph.invoke(null, { ...ctx.config, ...PASOS });
    expect(interruptOf(values)).toMatchObject({
      type: 'approve-stage',
      stage: 'problem-definition',
    });
    snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.tasks.some((tarea) => tarea.interrupts.length > 0)).toBe(true);
  });

  it('tras aprobar, el paso siguiente se detiene después del especialista de la etapa nueva', async () => {
    const ctx = setup();
    await ctx.graph.invoke(initialState(), ctx.config);
    await ctx.graph.invoke(new Command({ resume: approve }), { ...ctx.config, ...PASOS });

    const snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.values.meta.currentStage).toBe('target-users');
    expect(snapshot.next).toEqual(['validate']);
  });
});

/**
 * Una corrida guardada antes de que existiera la etapa 8 no trae la sección
 * `unitTests`, y el avance le dejó a la etapa un registro a medias. Reintentarla
 * tiene que llegar al gate, no fallar leyendo `provenance` de `undefined`.
 */
describe('corrida guardada antes de la etapa 8', () => {
  it('reintentada, corre la etapa y se detiene en su gate', async () => {
    const ctx = setup();
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- se descarta a propósito
    const { unitTests: _ausente, ...sinEtapa8 } = initialState();
    const vieja = {
      ...sinEtapa8,
      meta: { ...sinEtapa8.meta, currentStage: 'unit-tests' as const },
      stages: {
        ...sinEtapa8.stages,
        'unit-tests': { status: 'running', updatedAt: '2026-08-23T12:00:00.000Z' } as StageRecord,
      },
    };

    const values = await ctx.graph.invoke(vieja as never, ctx.config);

    expect(interruptOf(values).stage).toBe('unit-tests');
    expect(ctx.execution.specialistCalls).toEqual([{ stage: 'unit-tests', attempt: 1 }]);
  });
});
