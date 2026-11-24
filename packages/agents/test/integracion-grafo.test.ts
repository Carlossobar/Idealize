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
import type { OpenQuestion, ValidationVerdict } from '@idealize/schemas';
import {
  LlmStageExecution,
  V1_PREFIX,
  V2_PREFIX,
  a1Discovery,
  a2DataModel,
  a3ApiDesigner,
  a4UxDesigner,
  a5Architect,
  a6DocWriter,
  a7UnitTests,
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
  private readonly porPrefijo: Map<string, unknown>;

  constructor(veredictos: { v1?: ValidationVerdict; v2?: ValidationVerdict } = {}) {
    this.porPrefijo = new Map<string, unknown>([
      [a1Discovery.stablePrefix, GOLDEN.a1[0].output],
      [a2DataModel.stablePrefix, GOLDEN.a2],
      [a3ApiDesigner.stablePrefix, GOLDEN.a3],
      [a4UxDesigner.stablePrefix, GOLDEN.a4],
      [a5Architect.stablePrefix, GOLDEN.a5],
      [a6DocWriter.stablePrefix, GOLDEN.a6],
      [a7UnitTests.stablePrefix, GOLDEN.a7],
      [V1_PREFIX, veredictos.v1 ?? APRUEBA],
      [V2_PREFIX, veredictos.v2 ?? APRUEBA],
    ]);
  }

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

const APRUEBA: ValidationVerdict = { passed: true, findings: [], openQuestions: [] };
const approve: GateDecision = { type: 'approve', by: USER_ID };

function setup(veredictos: { v1?: ValidationVerdict; v2?: ValidationVerdict } = {}) {
  const transport = new TransportePorAgente(veredictos);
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

/** Preguntas que el gate pide responder, o error si el gate no es de bloqueantes. */
function bloqueantesDelGate(values: unknown): OpenQuestion[] {
  if (!isInterrupted<GateRequest>(values)) throw new Error('Se esperaba un gate');
  const peticion = values[INTERRUPT][0]?.value;
  if (peticion === undefined || peticion.type !== 'answer-blockers') {
    throw new Error(`Se esperaba un gate de bloqueantes, llegó "${peticion?.type}"`);
  }
  return peticion.questions;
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
 * Aprueba las nueve etapas completas del grafo (A1 a A7).
 */
async function aprobarTodasLasEtapas(ctx: Contexto): Promise<unknown> {
  await correrHasta(ctx, 9);
  return ctx.graph.invoke(new Command({ resume: approve }), ctx.config);
}

describe('grafo + agentes', () => {
  it('recorre las nueve etapas completas (A1 a A7) y se detiene en cada gate', async () => {
    expect(await correrHasta(setup(), 9)).toEqual([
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
    expect(snapshot.values.unitTests.provenance.producedBy).toBe('A7_UNITTESTS');
    expect(snapshot.values.documents.provenance.producedBy).toBe('A6_DOCWRITER');
  });

  it('llama a A1 una sola vez para sus tres etapas', async () => {
    const ctx = setup();
    await correrHasta(ctx, 3);
    expect(ctx.ledger.byAgent().find((fila) => fila.agentId === 'A1_DISCOVERY')?.calls).toBe(1);
  });

  it('emite el desglose de costo por agente al terminar cubriendo A1 a A7', async () => {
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
      'A7_UNITTESTS',
      // Los validadores gastan como cualquier otro agente y se contabilizan igual.
      'V1_CONSISTENCY',
      'V2_BLOCKING',
    ]);
    expect(ctx.ledger.formatBreakdown()).toContain('Costo total');
  });

  it('usa los modelos declarados por cada contrato (Sonnet para A1-A4, Opus para A5-A6)', async () => {
    const ctx = setup();
    await correrHasta(ctx, 9);
    // A1-A4 y V2 en Sonnet, A5-A6 en Opus, y V1 en Haiku, que es lo que lo
    // vuelve barato de ejecutar en cada etapa.
    expect(new Set(ctx.transport.modelosUsados)).toEqual(
      new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']),
    );
  });

  it('finaliza el flujo generando los documentos Markdown tras el último gate', async () => {
    const ctx = setup();
    const finalValues = (await aprobarTodasLasEtapas(ctx)) as {
      documents: { value: { documents: { kind: string }[] } };
    };
    expect(finalValues.documents.value.documents).toHaveLength(3);
    const kinds = finalValues.documents.value.documents.map((d) => d.kind).sort();
    expect(kinds).toEqual(['arquitectura', 'diseno', 'especificacion-producto']);
  });
});

/** ID-20: el efecto de una pregunta bloqueante sobre la corrida entera. */
describe('V2 detiene el grafo', () => {
  const bloqueante: OpenQuestion = {
    id: 'multi-organizacion',
    stage: 'problem-definition',
    question: '¿Varias organizaciones comparten la misma base de datos?',
    severity: 'blocking',
    rationale: 'Cambia la clave primaria de todas las entidades.',
    suggestedAnswers: ['Una sola', 'Varias'],
    fallbackAssumption: null,
    answer: null,
    answeredBy: null,
    answeredAt: null,
  };

  const conBloqueante = () =>
    setup({ v2: { passed: false, findings: [], openQuestions: [bloqueante] } });

  it('el primer gate pide respuestas en vez de aprobación', async () => {
    const ctx = conBloqueante();
    const values = await ctx.graph.invoke(stateWith(), ctx.config);
    expect(bloqueantesDelGate(values).map((q) => q.id)).toEqual(['multi-organizacion']);
  });

  it('rechaza aprobar una etapa con bloqueantes sin responder', async () => {
    const ctx = conBloqueante();
    await ctx.graph.invoke(stateWith(), ctx.config);
    await expect(
      ctx.graph.invoke(new Command({ resume: approve }), ctx.config),
    ).rejects.toThrow(/bloqueante/);
  });

  it('con la respuesta dada, la etapa deja de estar bloqueada', async () => {
    const ctx = conBloqueante();
    await ctx.graph.invoke(stateWith(), ctx.config);

    const respuesta: GateDecision = {
      type: 'answers',
      by: USER_ID,
      answers: { 'multi-organizacion': 'Una sola organización' },
    };
    await ctx.graph.invoke(new Command({ resume: respuesta }), ctx.config);

    const snapshot = await ctx.graph.getState(ctx.config);
    const guardada = snapshot.values.openQuestions.find(
      (q: OpenQuestion) => q.id === 'multi-organizacion',
    );
    expect(guardada?.answer).toBe('Una sola organización');
    expect(guardada?.answeredBy).toBe(USER_ID);
  });
});
