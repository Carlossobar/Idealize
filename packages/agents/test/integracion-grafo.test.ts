import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import type { LlmRequest, LlmResponse, LlmTransport } from '@idealize/llm';
import {
  Command,
  INTERRUPT,
  MemorySaver,
  buildIdealizeGraph,
  isInterrupted,
} from '@idealize/graph';
import type { GateDecision, GateRequest } from '@idealize/graph';
import {
  LlmStageExecution,
  a1Discovery,
  a2DataModel,
  a3ApiDesigner,
  a4UxDesigner,
  a5Architect,
  a6DocWriter,
} from '../src/index.js';
import { GOLDEN, RUN_ID, USER_ID, stateWith } from './helpers.js';

/**
 * Prueba que las tres piezas encajan: el grafo (ID-12) llama al puerto, la
 * implementación (ID-13 a ID-18) rutea al especialista correcto y el router
 * (ID-11) contabiliza el costo, todo sin tocar la API.
 *
 * El transporte elige la respuesta por el prefijo estable, que es lo único que
 * distingue a un agente de otro desde su punto de vista.
 */
class TransportePorAgente implements LlmTransport {
  readonly modelosUsados: string[] = [];
  private readonly porPrefijo = new Map<string, unknown>([
    [a1Discovery.stablePrefix, GOLDEN.a1[0].output],
    [a2DataModel.stablePrefix, GOLDEN.a2],
    [a3ApiDesigner.stablePrefix, GOLDEN.a3],
    [a4UxDesigner.stablePrefix, GOLDEN.a4],
    [a5Architect.stablePrefix, GOLDEN.a5],
    [a6DocWriter.stablePrefix, GOLDEN.a6],
  ]);

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    this.modelosUsados.push(request.model);
    const salida = this.porPrefijo.get(request.system[0]!.text);
    if (salida === undefined) throw new Error('Prefijo estable no reconocido');

    return {
      parsedOutput: salida as z.infer<TSchema>,
      usage: {
        inputTokens: 5_000,
        outputTokens: 3_000,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
      stopReason: 'end_turn',
      refusalCategory: null,
      model: request.model,
    };
  }
}

const approve: GateDecision = { type: 'approve', by: USER_ID };

function setup() {
  const transport = new TransportePorAgente();
  const ledger = new CostLedger(RUN_ID, 500_000);
  const router = new LlmRouter(transport, loadRouterConfig({}), ledger);
  const graph = buildIdealizeGraph({
    execution: new LlmStageExecution(router),
    checkpointer: new MemorySaver(),
    now: () => '2026-08-24T10:00:00.000Z',
  });
  return { transport, ledger, graph, config: { configurable: { thread_id: RUN_ID } } };
}

function etapaDelGate(values: unknown): string {
  if (!isInterrupted<GateRequest>(values)) throw new Error('Se esperaba un gate');
  const peticion = values[INTERRUPT][0]?.value;
  if (peticion === undefined) throw new Error('La interrupción no trae petición de gate');
  return peticion.stage;
}

type Contexto = ReturnType<typeof setup>;

/**
 * Corre la primera etapa y aprueba hasta detenerse en el gate número
 * `hastaGate`. Cada aprobación abre el gate siguiente, así que llegar a N
 * gates cuesta N-1 aprobaciones.
 */
async function correrHasta(ctx: Contexto, hastaGate: number): Promise<string[]> {
  let values: unknown = await ctx.graph.invoke(stateWith(), ctx.config);
  const etapas = [etapaDelGate(values)];
  while (etapas.length < hastaGate) {
    values = await ctx.graph.invoke(new Command({ resume: approve }), ctx.config);
    etapas.push(etapaDelGate(values));
  }
  return etapas;
}

/**
 * Aprueba las ocho etapas completas del grafo (A1 a A6).
 */
async function aprobarTodasLasEtapas(ctx: Contexto): Promise<unknown> {
  await correrHasta(ctx, 8);
  return ctx.graph.invoke(new Command({ resume: approve }), ctx.config);
}

describe('grafo + agentes', () => {
  it('recorre las ocho etapas completas (A1 a A6) y se detiene en cada gate', async () => {
    expect(await correrHasta(setup(), 8)).toEqual([
      'problem-definition',
      'target-users',
      'mvp-scope',
      'data-model',
      'api-design',
      'frontend-design',
      'architecture',
      'final-review',
    ]);
  });

  it('escribe cada sección con la procedencia del agente que la produjo', async () => {
    const ctx = setup();
    await aprobarTodasLasEtapas(ctx);

    const snapshot = await ctx.graph.getState(ctx.config);
    expect(snapshot.values.discovery.provenance.producedBy).toBe('A1_DISCOVERY');
    expect(snapshot.values.dataModel.provenance.producedBy).toBe('A2_DATAMODEL');
    expect(snapshot.values.apiSpec.provenance.producedBy).toBe('A3_APIDESIGNER');
    expect(snapshot.values.uxSpec.provenance.producedBy).toBe('A4_UXDESIGNER');
    expect(snapshot.values.architecture.provenance.producedBy).toBe('A5_ARCHITECT');
    expect(snapshot.values.documents.provenance.producedBy).toBe('A6_DOCWRITER');
  });

  it('llama a A1 una sola vez para sus tres etapas', async () => {
    const ctx = setup();
    await correrHasta(ctx, 3);
    expect(ctx.ledger.byAgent().find((fila) => fila.agentId === 'A1_DISCOVERY')?.calls).toBe(1);
  });

  it('emite el desglose de costo por agente al terminar cubriendo A1 a A6', async () => {
    const ctx = setup();
    await aprobarTodasLasEtapas(ctx);

    const agentes = ctx.ledger
      .byAgent()
      .map((fila) => fila.agentId)
      .sort();
    expect(agentes).toEqual([
      'A1_DISCOVERY',
      'A2_DATAMODEL',
      'A3_APIDESIGNER',
      'A4_UXDESIGNER',
      'A5_ARCHITECT',
      'A6_DOCWRITER',
    ]);
    expect(ctx.ledger.formatBreakdown()).toContain('Costo total');
  });

  it('usa los modelos declarados por cada contrato (Sonnet para A1-A4, Opus para A5-A6)', async () => {
    const ctx = setup();
    await correrHasta(ctx, 8);
    expect(new Set(ctx.transport.modelosUsados)).toEqual(
      new Set(['claude-sonnet-5', 'claude-opus-5']),
    );
  });

  it('finaliza el flujo generando los documentos Markdown tras el último gate', async () => {
    const ctx = setup();
    const finalValues = (await aprobarTodasLasEtapas(ctx)) as {
      documents: { value: { documents: { kind: string }[] } };
    };
    expect(finalValues.documents.value.documents).toHaveLength(2);
    const kinds = finalValues.documents.value.documents.map((d) => d.kind).sort();
    expect(kinds).toEqual(['arquitectura', 'especificacion-producto']);
  });
});

