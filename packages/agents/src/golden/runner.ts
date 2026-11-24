import { randomUUID } from 'node:crypto';
import {
  createInitialProjectState,
  type AgentId,
  type LlmCallRecord,
  type ModelId,
  type ProjectState,
} from '@idealize/schemas';
import {
  computeBatchCostUsd,
  runBatch,
  type BatchItem,
  type BatchTransport,
  type CostLedger,
  type RouterConfig,
  type RunBatchOptions,
} from '@idealize/llm';
import type { ErasedSpecialist } from '../specialist.js';
import { SPECIALISTS } from '../registry.js';
import { diffStructural, type Difference } from './compare.js';

/** Idea de prueba del golden set. */
export interface GoldenCase {
  id: string;
  title: string;
  rawIdea: string;
}

/**
 * Snapshots esperados, indexados por agente y por caso. Un caso sin snapshot
 * para un agente no es un fallo: se reporta como "sin referencia" y su salida
 * queda disponible para grabarla.
 */
export type GoldenSnapshots = Partial<Record<AgentId, Record<string, unknown>>>;

export interface StageResult {
  caseId: string;
  agentId: AgentId;
  output: unknown;
  /** `null` cuando no hay snapshot contra el que comparar. */
  differences: Difference[] | null;
  /** Problemas contra el schema del contrato. Vacío es lo esperado. */
  schemaIssues: string[];
  /** Invariantes del propio agente que la salida no cumple. */
  postcheckIssues: string[];
  costUsd: number;
}

export interface GoldenReport {
  results: StageResult[];
  totalCostUsd: number;
  /** Un caso sin snapshot no cuenta como regresión: no hay nada que romper. */
  regressions: StageResult[];
}

/** Sección del estado que alimenta cada especialista. */
const SECTION_FOR_AGENT = {
  A1_DISCOVERY: 'discovery',
  A2_DATAMODEL: 'dataModel',
  A3_APIDESIGNER: 'apiSpec',
  A4_UXDESIGNER: 'uxSpec',
  A5_ARCHITECT: 'architecture',
  A7_UNITTESTS: 'unitTests',
  A6_DOCWRITER: 'documents',
} as const satisfies Partial<Record<AgentId, keyof ProjectState>>;

const ORDEN: readonly ErasedSpecialist[] = [
  SPECIALISTS.A1_DISCOVERY,
  SPECIALISTS.A2_DATAMODEL,
  SPECIALISTS.A3_APIDESIGNER,
  SPECIALISTS.A4_UXDESIGNER,
  SPECIALISTS.A5_ARCHITECT,
  SPECIALISTS.A7_UNITTESTS,
  SPECIALISTS.A6_DOCWRITER,
] as unknown as readonly ErasedSpecialist[];

const SIN_FEEDBACK = {
  attempt: 1 as const,
  findings: [],
  answeredQuestions: [],
  rejectionNotes: [],
};

export interface RunGoldenSetOptions {
  cases: readonly GoldenCase[];
  snapshots: GoldenSnapshots;
  transport: BatchTransport;
  config: RouterConfig;
  ledger: CostLedger;
  /** Marca de tiempo fija, para que dos corridas del runner sean comparables. */
  now?: () => string;
  onStage?: (agentId: AgentId, resultados: readonly StageResult[]) => void;
  batch?: RunBatchOptions;
}

/**
 * Corre el pipeline completo sobre el golden set y compara cada etapa con su
 * snapshot.
 *
 * El lote agrupa **los casos entre sí**, no las etapas: A2 necesita el
 * Discovery aprobado, así que las etapas siguen siendo secuenciales. Con dos
 * casos son siete lotes de dos peticiones, todos con el descuento del 50%.
 *
 * Cada etapa se auto-aprueba: el gate humano no tiene sentido en una corrida de
 * regresión, y sin aprobar no habría estado para la etapa siguiente.
 */
export async function runGoldenSet(options: RunGoldenSetOptions): Promise<GoldenReport> {
  const { cases, snapshots, transport, config, ledger } = options;
  const now = options.now ?? (() => new Date().toISOString());

  const estados = new Map<string, ProjectState>(
    cases.map((caso) => [
      caso.id,
      createInitialProjectState({
        projectId: randomUUID(),
        runId: ledger.runId,
        title: caso.title,
        rawIdea: caso.rawIdea,
        createdBy: randomUUID(),
        now: now(),
      }),
    ]),
  );

  const results: StageResult[] = [];

  for (const specialist of ORDEN) {
    const agentId = specialist.contract.id;
    const route = config.routes[agentId];
    if (route === undefined) throw new Error(`No hay ruta configurada para ${agentId}`);

    const entradas = cases.map((caso) => {
      const state = estados.get(caso.id)!;
      const input = specialist.buildInput(state, SIN_FEEDBACK);
      return { caso, input };
    });

    const items: BatchItem[] = entradas.map(({ caso, input }) => ({
      customId: caso.id,
      model: route.model,
      maxTokens: route.maxTokens,
      effort: route.effort,
      system: [{ text: specialist.stablePrefix, cacheable: config.promptCachingEnabled }],
      userContent: specialist.renderUserContent(input as never),
      outputSchema: specialist.contract.output,
    }));

    ledger.assertWithinBudget();
    const respuestas = await runBatch(transport, items, options.batch);
    const deLaEtapa: StageResult[] = [];

    for (const { caso, input } of entradas) {
      const respuesta = respuestas.get(caso.id);
      if (respuesta === undefined) {
        throw new Error(`El lote de ${agentId} no devolvió respuesta para el caso "${caso.id}".`);
      }

      const costUsd = computeBatchCostUsd(route.model, respuesta.usage, new Date(now()));
      ledger.record(registro(ledger.runId, agentId, route.model, respuesta, costUsd, now()));

      const parsed = specialist.contract.output.safeParse(respuesta.parsedOutput);
      const resultado: StageResult = {
        caseId: caso.id,
        agentId,
        output: respuesta.parsedOutput,
        differences: null,
        schemaIssues: parsed.success
          ? []
          : parsed.error.issues.map(
              (issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`,
            ),
        postcheckIssues: [],
        costUsd,
      };

      if (parsed.success) {
        // El snapshot es de lo que devolvió el modelo; el postcheck y la etapa
        // siguiente ven la salida ya armada, como en una corrida.
        const salidaDeEtapa = specialist.assemble
          ? specialist.assemble(parsed.data as never, input as never)
          : parsed.data;
        resultado.postcheckIssues = specialist.postcheck(salidaDeEtapa as never, input as never);

        const esperado = snapshots[agentId]?.[caso.id];
        if (esperado !== undefined) {
          resultado.differences = diffStructural(esperado, parsed.data);
        }

        // La etapa se da por aprobada para que la siguiente tenga con qué correr.
        estados.set(caso.id, aprobar(estados.get(caso.id)!, agentId, salidaDeEtapa, now()));
      }

      deLaEtapa.push(resultado);
      results.push(resultado);
    }

    options.onStage?.(agentId, deLaEtapa);

    // Sin la salida de esta etapa, la siguiente no tiene insumo: se corta acá.
    if (deLaEtapa.some((resultado) => resultado.schemaIssues.length > 0)) break;
  }

  return {
    results,
    totalCostUsd: results.reduce((total, resultado) => total + resultado.costUsd, 0),
    regressions: results.filter(esRegresion),
  };
}

/** Un resultado es regresión si no valida, incumple sus invariantes o cambió de forma. */
export function esRegresion(resultado: StageResult): boolean {
  return (
    resultado.schemaIssues.length > 0 ||
    resultado.postcheckIssues.length > 0 ||
    (resultado.differences !== null && resultado.differences.length > 0)
  );
}

function registro(
  runId: string,
  agentId: AgentId,
  model: ModelId,
  respuesta: { usage: LlmCallRecord['usage']; stopReason: string | null },
  costUsd: number,
  at: string,
): LlmCallRecord {
  return {
    callId: randomUUID(),
    runId,
    agentId,
    model,
    effort: 'high',
    usage: respuesta.usage,
    costUsd,
    // El lote no da latencia por petición: lo que se mide es el lote entero.
    latencyMs: 0,
    at,
    stopReason: respuesta.stopReason,
    attempt: 1,
  };
}

/** Deja la sección del agente aprobada, con la procedencia que le corresponde. */
function aprobar(
  state: ProjectState,
  agentId: keyof typeof SECTION_FOR_AGENT | AgentId,
  value: unknown,
  at: string,
): ProjectState {
  const section = SECTION_FOR_AGENT[agentId as keyof typeof SECTION_FOR_AGENT];
  if (section === undefined) return state;

  return {
    ...state,
    [section]: {
      value,
      provenance: {
        producedBy: agentId,
        runId: state.meta.runId,
        at,
        editedByHuman: false,
        editedBy: null,
      },
    },
  } as ProjectState;
}
