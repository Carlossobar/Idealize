import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import type { LlmRequest, LlmResponse, LlmTransport } from '@idealize/llm';
import {
  LlmStageExecution,
  MissingApprovedStageError,
  UnimplementedStageError,
  a2DataModel,
} from '../src/index.js';
import { GOLDEN, RUN_ID, clone, fullState, stateWith } from './helpers.js';

class FakeTransport implements LlmTransport {
  readonly requests: LlmRequest<z.ZodType>[] = [];
  constructor(private readonly output: unknown) {}

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    this.requests.push(request as LlmRequest<z.ZodType>);
    return {
      parsedOutput: this.output as z.infer<TSchema>,
      usage: {
        inputTokens: 4_000,
        outputTokens: 2_000,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
      stopReason: 'end_turn',
      refusalCategory: null,
      model: request.model,
    };
  }
}

function build(output: unknown) {
  const transport = new FakeTransport(output);
  const ledger = new CostLedger(RUN_ID, 500_000);
  const router = new LlmRouter(transport, loadRouterConfig({}), ledger);
  return { transport, ledger, execution: new LlmStageExecution(router) };
}

const feedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };

describe('runSpecialist', () => {
  it('rutea la etapa a su especialista y devuelve quién la produjo', async () => {
    const { execution } = build(GOLDEN.a2);
    const result = await execution.runSpecialist({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      feedback,
    });
    expect(result.producedBy).toBe('A2_DATAMODEL');
  });

  it('usa el modelo configurado para ese agente y su prefijo estable', async () => {
    const { transport, execution } = build(GOLDEN.a2);
    await execution.runSpecialist({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      feedback,
    });

    const request = transport.requests[0]!;
    expect(request.model).toBe('claude-sonnet-5');
    expect(request.system[0]!.text).toBe(a2DataModel.stablePrefix);
    expect(request.system[0]!.cacheable).toBe(true);
  });

  it('manda los datos del proyecto en el mensaje, fuera del prefijo cacheado', async () => {
    const { transport, execution } = build(GOLDEN.a2);
    await execution.runSpecialist({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      feedback,
    });

    const request = transport.requests[0]!;
    expect(request.userContent).toContain('rotación');
    expect(request.system[0]!.text).not.toContain('rotación');
  });

  it('anota el costo de la llamada en el libro de la corrida', async () => {
    const { ledger, execution } = build(GOLDEN.a2);
    await execution.runSpecialist({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      feedback,
    });
    expect(ledger.byAgent()[0]!.agentId).toBe('A2_DATAMODEL');
    expect(ledger.totalCostUsd).toBeGreaterThan(0);
  });

  it('falla con un error claro si la etapa anterior no fue aprobada', async () => {
    const { execution } = build(GOLDEN.a2);
    await expect(
      execution.runSpecialist({ stage: 'data-model', state: stateWith({}), feedback }),
    ).rejects.toThrow(MissingApprovedStageError);
  });

  it('rutea la etapa architecture a A5 Architect', async () => {
    const { execution } = build(GOLDEN.a5);
    const result = await execution.runSpecialist({
      stage: 'architecture',
      state: fullState(),
      feedback,
    });
    expect(result.producedBy).toBe('A5_ARCHITECT');
  });

  it('falla con un error claro en una etapa cuyo agente no existe', async () => {
    const { execution } = build(GOLDEN.a2);
    await expect(
      execution.runSpecialist({
        stage: 'etapa-inexistente' as unknown as import('@idealize/schemas').StageId,
        state: fullState(),
        feedback,
      }),
    ).rejects.toThrow(UnimplementedStageError);
  });
});

describe('validate — mitad determinista de V1', () => {
  it('aprueba un candidato coherente', async () => {
    const { execution } = build(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      candidate: GOLDEN.a2,
    });
    expect(verdict.passed).toBe(true);
    expect(verdict.findings).toEqual([]);
  });

  it('convierte los postchecks fallidos en hallazgos', async () => {
    const roto = clone(GOLDEN.a2) as { relationships: { toEntityId: string }[] };
    roto.relationships[0]!.toEntityId = 'departamento';

    const { execution } = build(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      candidate: roto,
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.findings[0]!.detectedBy).toBe('deterministic');
    expect(verdict.findings.map((f) => f.message).join(' ')).toContain('departamento');
  });

  it('rechaza un candidato que ni siquiera valida contra el schema', async () => {
    const { execution } = build(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      candidate: { entities: [] },
    });
    expect(verdict.passed).toBe(false);
    expect(verdict.findings.length).toBeGreaterThan(0);
  });

  it('no produce preguntas bloqueantes: eso llega en ID-20', async () => {
    const { execution } = build(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: stateWith({ discovery: GOLDEN.a1[0].output }),
      candidate: GOLDEN.a2,
    });
    expect(verdict.openQuestions).toEqual([]);
  });
});
