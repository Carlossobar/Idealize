import { describe, expect, it } from 'vitest';
import { CostLedger, computeCostUsd, loadRouterConfig, runBatch } from '@idealize/llm';
import type {
  BatchItem,
  BatchItemResult,
  BatchStatus,
  BatchTransport,
} from '@idealize/llm';
import { BatchItemsFailedError, BatchTimeoutError } from '@idealize/llm';
import {
  a1Discovery,
  a2DataModel,
  a3ApiDesigner,
  a4UxDesigner,
  a5Architect,
  a6DocWriter,
  a7UnitTests,
  diffStructural,
  esRegresion,
  formatDifferences,
  runGoldenSet,
  type GoldenCase,
  type GoldenSnapshots,
} from '../src/index.js';
import { GOLDEN, NOW, RUN_ID, clone } from './helpers.js';

const USO = {
  inputTokens: 8_000,
  outputTokens: 4_000,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
};

/** Devuelve la salida que corresponde al prefijo estable de cada especialista. */
class LoteFalso implements BatchTransport {
  readonly lotes: BatchItem[][] = [];

  constructor(private readonly salidas: Map<string, (caseId: string) => unknown>) {}

  async submit(items: readonly BatchItem[]): Promise<string> {
    this.lotes.push([...items]);
    return `batch_${this.lotes.length}`;
  }

  async status(batchId: string): Promise<BatchStatus> {
    const items = this.lotes[Number(batchId.replace('batch_', '')) - 1] ?? [];
    return {
      batchId,
      processingStatus: 'ended',
      succeeded: items.length,
      errored: 0,
      canceled: 0,
      expired: 0,
    };
  }

  async results(batchId: string): Promise<BatchItemResult[]> {
    const items = this.lotes[Number(batchId.replace('batch_', '')) - 1] ?? [];
    return items.map((item) => {
      const producir = this.salidas.get(item.system[0]!.text);
      if (producir === undefined) throw new Error('Prefijo estable no reconocido en el lote');
      return {
        customId: item.customId,
        parsedOutput: producir(item.customId),
        usage: USO,
        stopReason: 'end_turn',
        error: null,
      };
    });
  }
}

const CASO_ROTACION = GOLDEN.a1[0].input as GoldenCase;

function salidasDelGolden(
  overrides: {
    a1?: unknown;
    a2?: unknown;
    a3?: unknown;
    a4?: unknown;
    a5?: unknown;
    a6?: unknown;
    a7?: unknown;
  } = {},
): Map<string, (caseId: string) => unknown> {
  return new Map([
    [a1Discovery.stablePrefix, () => overrides.a1 ?? GOLDEN.a1[0].output],
    [a2DataModel.stablePrefix, () => overrides.a2 ?? GOLDEN.a2],
    [a3ApiDesigner.stablePrefix, () => overrides.a3 ?? GOLDEN.a3],
    [a4UxDesigner.stablePrefix, () => overrides.a4 ?? GOLDEN.a4],
    [a5Architect.stablePrefix, () => overrides.a5 ?? GOLDEN.a5],
    [a6DocWriter.stablePrefix, () => overrides.a6 ?? GOLDEN.a6],
    [a7UnitTests.stablePrefix, () => overrides.a7 ?? GOLDEN.a7],
  ]);
}

const SNAPSHOTS: GoldenSnapshots = {
  A1_DISCOVERY: { 'rotacion-soporte': GOLDEN.a1[0].output },
  A2_DATAMODEL: { 'rotacion-soporte': GOLDEN.a2 },
  A3_APIDESIGNER: { 'rotacion-soporte': GOLDEN.a3 },
  A4_UXDESIGNER: { 'rotacion-soporte': GOLDEN.a4 },
  A5_ARCHITECT: { 'rotacion-soporte': GOLDEN.a5 },
  A7_UNITTESTS: { 'rotacion-soporte': GOLDEN.a7 },
  A6_DOCWRITER: { 'rotacion-soporte': GOLDEN.a6 },
};

function correr(
  salidas: Map<string, (caseId: string) => unknown>,
  extra: { cases?: GoldenCase[]; snapshots?: GoldenSnapshots } = {},
) {
  const transport = new LoteFalso(salidas);
  const ledger = new CostLedger(RUN_ID, 500_000);
  return {
    transport,
    ledger,
    report: runGoldenSet({
      cases: extra.cases ?? [CASO_ROTACION],
      snapshots: extra.snapshots ?? SNAPSHOTS,
      transport,
      config: loadRouterConfig({}),
      ledger,
      now: () => NOW,
    }),
  };
}

describe('runner del golden set', () => {
  it('recorre el pipeline completo y no reporta regresiones contra su propio snapshot', async () => {
    const { report } = correr(salidasDelGolden());
    const resultado = await report;

    expect(resultado.results.map((r) => r.agentId)).toEqual([
      'A1_DISCOVERY',
      'A2_DATAMODEL',
      'A3_APIDESIGNER',
      'A4_UXDESIGNER',
      'A5_ARCHITECT',
      'A7_UNITTESTS',
      'A6_DOCWRITER',
    ]);
    expect(resultado.regressions).toEqual([]);
  });

  it('manda una petición por caso en cada lote, no un lote por petición', async () => {
    const dosCasos = [CASO_ROTACION, GOLDEN.a1[1].input as GoldenCase];
    const { transport, report } = correr(salidasDelGolden(), { cases: dosCasos });
    await report;

    expect(transport.lotes).toHaveLength(7);
    for (const lote of transport.lotes) {
      expect(lote.map((item) => item.customId)).toEqual([
        'rotacion-soporte',
        'taller-repuestos',
      ]);
    }
  });

  it('cachea el prefijo estable también en los lotes', async () => {
    const { transport, report } = correr(salidasDelGolden());
    await report;
    expect(transport.lotes[0]![0]!.system[0]!.cacheable).toBe(true);
  });

  it('cobra la mitad, que es la razón de usar lotes', async () => {
    const { ledger, report } = correr(salidasDelGolden());
    await report;

    const sinDescuento = computeCostUsd('claude-sonnet-5', USO, new Date(NOW));
    const primera = ledger.snapshot().calls[0]!;
    expect(primera.costUsd).toBeCloseTo(sinDescuento / 2, 10);
  });

  it('alimenta cada etapa con la salida aprobada de la anterior', async () => {
    const { transport, report } = correr(salidasDelGolden());
    await report;

    // A3 recibe el modelo de datos que A2 produjo en el lote anterior.
    const contenidoA3 = transport.lotes[2]![0]!.userContent;
    expect(contenidoA3).toContain('Modelo de datos aprobado');
    expect(contenidoA3).toContain(GOLDEN.a2.entities[0]!.tableName);
  });

  it('reporta una diferencia estructural contra el snapshot', async () => {
    const a2Cambiado = clone(GOLDEN.a2);
    a2Cambiado.entities[0]!.attributes[0]!.type = 'text';

    const { report } = correr(salidasDelGolden({ a2: a2Cambiado }));
    const resultado = await report;

    const deA2 = resultado.results.find((r) => r.agentId === 'A2_DATAMODEL')!;
    expect(deA2.differences?.length).toBeGreaterThan(0);
    expect(resultado.regressions).toContain(deA2);
  });

  it('reporta una entidad que desapareció como id faltante', async () => {
    const a2Cambiado = clone(GOLDEN.a2);
    const eliminada = a2Cambiado.entities.pop()!;

    const { report } = correr(salidasDelGolden({ a2: a2Cambiado }));
    const deA2 = (await report).results.find((r) => r.agentId === 'A2_DATAMODEL')!;

    expect(deA2.differences).toContainEqual({
      kind: 'id-faltante',
      path: `entities[${eliminada.id}]`,
    });
  });

  it('un caso sin snapshot se reporta como sin referencia, no como regresión', async () => {
    const { report } = correr(salidasDelGolden(), { snapshots: {} });
    const resultado = await report;

    expect(resultado.results.every((r) => r.differences === null)).toBe(true);
    expect(resultado.regressions).toEqual([]);
  });

  it('marca como regresión una salida que no valida contra el contrato', async () => {
    const { report } = correr(salidasDelGolden({ a2: { entities: [] } }));
    const resultado = await report;

    const deA2 = resultado.results.find((r) => r.agentId === 'A2_DATAMODEL')!;
    expect(deA2.schemaIssues.length).toBeGreaterThan(0);
    expect(esRegresion(deA2)).toBe(true);
    // Sin modelo de datos válido, A3 no tiene con qué correr.
    expect(resultado.results.map((r) => r.agentId)).toEqual(['A1_DISCOVERY', 'A2_DATAMODEL']);
  });

  it('marca como regresión una salida que rompe sus propias invariantes', async () => {
    const a3Roto = clone(GOLDEN.a3);
    a3Roto.endpoints[0]!.touchesEntityIds = ['tabla-fantasma'];

    const { report } = correr(salidasDelGolden({ a3: a3Roto }));
    const deA3 = (await report).results.find((r) => r.agentId === 'A3_APIDESIGNER')!;

    expect(deA3.postcheckIssues.join(' ')).toContain('tabla-fantasma');
    expect(esRegresion(deA3)).toBe(true);
  });
});

describe('comparación estructural', () => {
  it('ignora la redacción y la confianza declarada', () => {
    const esperado = { id: 'x', description: 'Una descripción', confidence: 0.9 };
    const actual = { id: 'x', description: 'Otra redacción distinta', confidence: 0.4 };
    expect(diffStructural(esperado, actual)).toEqual([]);
  });

  it('sí detecta que la prosa cambió de cantidad', () => {
    const esperado = { goals: ['a', 'b', 'c'] };
    const actual = { goals: ['a'] };
    expect(diffStructural(esperado, actual)).toEqual([
      { kind: 'conteo', path: 'goals', expected: 3, actual: 1 },
    ]);
  });

  it('empareja por id en vez de por posición', () => {
    const esperado = { items: [{ id: 'a', tipo: 'uuid' }, { id: 'b', tipo: 'text' }] };
    const actual = { items: [{ id: 'b', tipo: 'text' }, { id: 'a', tipo: 'uuid' }] };
    expect(diffStructural(esperado, actual)).toEqual([]);
  });

  it('reporta el campo exacto que cambió, con su ruta', () => {
    const esperado = { items: [{ id: 'a', tipo: 'uuid' }] };
    const actual = { items: [{ id: 'a', tipo: 'text' }] };
    expect(diffStructural(esperado, actual)).toEqual([
      { kind: 'valor', path: 'items[a].tipo', expected: 'uuid', actual: 'text' },
    ]);
  });

  it('distingue lo que falta de lo que sobra', () => {
    const esperado = { items: [{ id: 'a' }, { id: 'b' }] };
    const actual = { items: [{ id: 'a' }, { id: 'c' }] };
    expect(diffStructural(esperado, actual)).toEqual([
      { kind: 'id-faltante', path: 'items[b]' },
      { kind: 'id-nuevo', path: 'items[c]' },
    ]);
  });

  it('compara arrays sin id solo por cantidad', () => {
    expect(diffStructural({ xs: [1, 2, 3] }, { xs: [1, 2] })).toEqual([
      { kind: 'conteo', path: 'xs', expected: 3, actual: 2 },
    ]);
  });

  it('formatea las diferencias para el log', () => {
    const texto = formatDifferences(
      diffStructural({ items: [{ id: 'a', tipo: 'uuid' }] }, { items: [{ id: 'a', tipo: 'text' }] }),
    );
    expect(texto).toContain('items[a].tipo');
    expect(formatDifferences([])).toContain('sin diferencias');
  });
});

describe('espera de un lote', () => {
  class LoteLento implements BatchTransport {
    consultas = 0;
    constructor(
      private readonly listoEn: number,
      private readonly fallidas: BatchItemResult[] = [],
    ) {}

    async submit(): Promise<string> {
      return 'batch_lento';
    }

    async status(batchId: string): Promise<BatchStatus> {
      this.consultas += 1;
      return {
        batchId,
        processingStatus: this.consultas >= this.listoEn ? 'ended' : 'in_progress',
        succeeded: 1,
        errored: this.fallidas.length,
        canceled: 0,
        expired: 0,
      };
    }

    async results(): Promise<BatchItemResult[]> {
      return this.fallidas.length > 0
        ? this.fallidas
        : [
            {
              customId: 'uno',
              parsedOutput: { ok: true },
              usage: USO,
              stopReason: 'end_turn',
              error: null,
            },
          ];
    }
  }

  const sinDormir = async () => {};

  it('espera hasta que el lote termina', async () => {
    const transport = new LoteLento(3);
    const resultados = await runBatch(transport, [], { sleep: sinDormir, pollIntervalMs: 0 });
    expect(transport.consultas).toBe(3);
    expect(resultados.get('uno')?.parsedOutput).toEqual({ ok: true });
  });

  it('falla con los ids de las peticiones que se hundieron', async () => {
    const transport = new LoteLento(1, [
      {
        customId: 'taller-repuestos',
        parsedOutput: null,
        usage: USO,
        stopReason: null,
        error: 'errored',
      },
    ]);

    await expect(runBatch(transport, [], { sleep: sinDormir })).rejects.toThrow(
      BatchItemsFailedError,
    );
  });

  it('se rinde si el lote no termina dentro del tope de espera', async () => {
    const transport = new LoteLento(Number.MAX_SAFE_INTEGER);
    await expect(
      runBatch(transport, [], { sleep: sinDormir, pollIntervalMs: 0, timeoutMs: 0 }),
    ).rejects.toThrow(BatchTimeoutError);
  });
});
