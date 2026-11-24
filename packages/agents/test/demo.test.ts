import { describe, expect, it } from 'vitest';
import { CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import {
  DemoTransport,
  LlmStageExecution,
  llmModeFromEnv,
  loadDemoCases,
  stageExecutionFromEnv,
} from '../src/index.js';
import { GOLDEN, RUN_ID, stateWith } from './helpers.js';

const ejecucion = () =>
  new LlmStageExecution(
    new LlmRouter(new DemoTransport(), loadRouterConfig({}), new CostLedger(RUN_ID, 500_000)),
  );

const feedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };

describe('modo demo', () => {
  it('ofrece los cinco casos del golden set, con rotacion-soporte primero', () => {
    const casos = loadDemoCases();
    expect(casos.map((c) => c.id)[0]).toBe('rotacion-soporte');
    expect(casos.length).toBeGreaterThanOrEqual(5);
  });

  it('A1 responde con el caso cuya idea coincide', async () => {
    const caso = GOLDEN.a1.find((c) => c.input.id === 'pedidos-colaciones')!;
    const { value } = await ejecucion().runSpecialist({
      stage: 'problem-definition',
      state: stateWith({}, { title: caso.input.title, rawIdea: caso.input.rawIdea }),
      feedback,
    });
    expect(value).toMatchObject({ problem: { statement: caso.output.problem.statement } });
  });

  it('A2 reconoce el caso por el problema aprobado', async () => {
    const caso = GOLDEN.a2Casos.find((c) => c.id === 'voluntariado-ong')!;
    const { value } = await ejecucion().runSpecialist({
      stage: 'data-model',
      state: stateWith({ discovery: caso.discovery }),
      feedback,
    });
    expect((value as { entities: { id: string }[] }).entities.map((e) => e.id)).toEqual(
      caso.dataModel.entities.map((e) => e.id),
    );
  });

  it('una idea fuera del golden set recibe el primer caso en vez de fallar', async () => {
    const { value } = await ejecucion().runSpecialist({
      stage: 'problem-definition',
      state: stateWith({}, { title: 'Otra cosa', rawIdea: 'Una idea que nadie escribió antes.' }),
      feedback,
    });
    expect(value).toMatchObject({ problem: { statement: GOLDEN.a1[0].output.problem.statement } });
  });

  it('V1 y V2 aprueban, así que el golden pasa la validación completa', async () => {
    const verdict = await ejecucion().validate({
      stage: 'problem-definition',
      state: stateWith(),
      candidate: GOLDEN.a1[0].output,
    });
    expect(verdict.passed).toBe(true);
  });

  it('elige el modo por el entorno: demo sin llave y proveedores configurados', () => {
    expect(llmModeFromEnv({})).toBe('demo');
    expect(llmModeFromEnv({ ANTHROPIC_API_KEY: 'sk-ant-x' })).toBe('anthropic');
    expect(llmModeFromEnv({ ANTHROPIC_API_KEY: 'sk-ant-x', LLM_PROVIDER: 'demo' })).toBe('demo');
    expect(llmModeFromEnv({ LLM_PROVIDER: 'foundry' })).toBe('foundry');
    expect(llmModeFromEnv({ LLM_PROVIDER: 'vertex' })).toBe('vertex');
    expect(stageExecutionFromEnv({}).demoCases.length).toBeGreaterThanOrEqual(5);
  });
});
