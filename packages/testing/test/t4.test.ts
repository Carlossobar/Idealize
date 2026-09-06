import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentId, CriterionScore } from '@idealize/schemas';
import {
  DEFAULT_THRESHOLDS,
  RUBRICS,
  appendHistory,
  checkThresholds,
  detectRegressions,
  formatVerdicts,
  missingCriteria,
  readHistory,
  rubricFor,
  t4AgentEval,
  weightedScore,
  type Criterion,
  type EvalRecord,
} from '../src/index.js';

const puntaje = (criterionId: string, score: number): CriterionScore => ({
  criterionId,
  score,
  justification: 'Porque sí',
  evidence: null,
});

const registro = (overrides: Partial<EvalRecord> = {}): EvalRecord => ({
  commit: 'abc1234',
  at: '2026-09-06T10:00:00.000Z',
  agentId: 'A1_DISCOVERY',
  caseId: 'rotacion-soporte',
  overall: 4,
  scores: [],
  ...overrides,
});

describe('rúbricas', () => {
  const agentes = Object.keys(RUBRICS) as AgentId[];

  it('cubre los seis agentes especialistas', () => {
    expect(agentes.sort()).toEqual([
      'A1_DISCOVERY',
      'A2_DATAMODEL',
      'A3_APIDESIGNER',
      'A4_UXDESIGNER',
      'A5_ARCHITECT',
      'A6_DOCWRITER',
    ]);
  });

  it('los pesos de cada rúbrica suman uno', () => {
    for (const agentId of agentes) {
      const total = rubricFor(agentId).reduce((suma, criterio) => suma + criterio.weight, 0);
      expect(total, agentId).toBeCloseTo(1, 5);
    }
  });

  it('cada criterio declara sus dos anclas, que es lo que evita puntuar por impresión', () => {
    for (const agentId of agentes) {
      for (const criterio of rubricFor(agentId)) {
        expect(criterio.anchors.low.length, `${agentId}/${criterio.id}`).toBeGreaterThan(20);
        expect(criterio.anchors.high.length, `${agentId}/${criterio.id}`).toBeGreaterThan(20);
      }
    }
  });

  it('los ids son únicos dentro de cada agente', () => {
    for (const agentId of agentes) {
      const ids = rubricFor(agentId).map((criterio) => criterio.id);
      expect(new Set(ids).size, agentId).toBe(ids.length);
    }
  });

  it('la autorización es lo que más pesa en A3', () => {
    const rubrica = rubricFor('A3_APIDESIGNER');
    const mayor = [...rubrica].sort((a, b) => b.weight - a.weight)[0]!;
    expect(mayor.id).toBe('autorizacion-explicita');
  });

  it('a A3 se le exige más que a los demás', () => {
    expect(DEFAULT_THRESHOLDS.A3_APIDESIGNER!).toBeGreaterThan(DEFAULT_THRESHOLDS.A4_UXDESIGNER!);
  });

  it('falla claro si se pide la rúbrica de un agente que no tiene', () => {
    expect(() => rubricFor('V1_CONSISTENCY')).toThrow(/No hay rúbrica/);
  });

  it('al documento final se le exige tanto como a la API', () => {
    expect(DEFAULT_THRESHOLDS.A6_DOCWRITER!).toBe(DEFAULT_THRESHOLDS.A3_APIDESIGNER!);
  });
});

describe('promedio ponderado', () => {
  const rubrica: Criterion[] = [
    {
      id: 'pesado',
      name: 'Pesado',
      weight: 0.8,
      description: 'x',
      anchors: { low: 'x', high: 'y' },
    },
    {
      id: 'liviano',
      name: 'Liviano',
      weight: 0.2,
      description: 'x',
      anchors: { low: 'x', high: 'y' },
    },
  ];

  it('pondera por el peso del criterio, no por su cantidad', () => {
    const score = weightedScore(rubrica, [puntaje('pesado', 2), puntaje('liviano', 5)]);
    expect(score).toBe(2.6);
  });

  it('renormaliza cuando el juez se saltó un criterio', () => {
    expect(weightedScore(rubrica, [puntaje('pesado', 4)])).toBe(4);
  });

  it('ignora puntajes de criterios que la rúbrica no tiene', () => {
    const score = weightedScore(rubrica, [puntaje('pesado', 3), puntaje('inventado', 5)]);
    expect(score).toBe(3);
  });

  it('falla si el juez no puntuó nada de la rúbrica', () => {
    expect(() => weightedScore(rubrica, [puntaje('inventado', 5)])).toThrow(/ningún criterio/);
  });

  it('nombra los criterios sin puntuar', () => {
    expect(missingCriteria(rubrica, [puntaje('pesado', 4)])).toEqual(['liviano']);
  });
});

describe('umbrales', () => {
  it('promedia todos los casos de un agente', () => {
    const verdicts = checkThresholds([
      registro({ overall: 4 }),
      registro({ caseId: 'taller-repuestos', overall: 3 }),
    ]);
    expect(verdicts[0]!.average).toBe(3.5);
  });

  it('falla el agente que cae bajo su umbral', () => {
    const verdicts = checkThresholds(
      [registro({ agentId: 'A3_APIDESIGNER', overall: 3.5 })],
      DEFAULT_THRESHOLDS,
    );
    expect(verdicts[0]!.passed).toBe(false);
    expect(verdicts[0]!.threshold).toBe(3.8);
  });

  it('pasa el agente que llega justo al umbral', () => {
    const verdicts = checkThresholds([registro({ overall: 3.5 })], { A1_DISCOVERY: 3.5 });
    expect(verdicts[0]!.passed).toBe(true);
  });

  it('señala los peores casos, que son los que hay que mirar', () => {
    const verdicts = checkThresholds([
      registro({ caseId: 'bueno', overall: 4.8 }),
      registro({ caseId: 'malo', overall: 2.1 }),
    ]);
    expect(verdicts[0]!.worstCases[0]).toEqual({ caseId: 'malo', overall: 2.1 });
  });

  it('formatea el veredicto para el log del CI', () => {
    const texto = formatVerdicts(checkThresholds([registro({ overall: 2 })]));
    expect(texto).toContain('BAJO EL UMBRAL');
  });
});

describe('regresiones entre commits', () => {
  const anterior = [
    registro({ commit: 'viejo', at: '2026-09-01T00:00:00.000Z', overall: 4.5 }),
  ];
  const actual = (overall: number) => [registro({ commit: 'nuevo', overall })];

  it('detecta una caída aunque el agente siga sobre el umbral', () => {
    const regresiones = detectRegressions(anterior, actual(3.6));
    expect(regresiones[0]).toEqual({
      agentId: 'A1_DISCOVERY',
      previous: 4.5,
      current: 3.6,
      delta: -0.9,
    });
  });

  it('tolera el ruido propio de un juez LLM', () => {
    expect(detectRegressions(anterior, actual(4.3))).toEqual([]);
  });

  it('no reporta una mejora', () => {
    expect(detectRegressions(anterior, actual(4.9))).toEqual([]);
  });

  it('compara contra el commit anterior, no contra el mismo', () => {
    const historial = [...anterior, registro({ commit: 'nuevo', overall: 3.6 })];
    expect(detectRegressions(historial, actual(3.6))).toHaveLength(1);
  });

  it('no reporta nada la primera vez que se evalúa un agente', () => {
    expect(detectRegressions([], actual(2))).toEqual([]);
  });
});

describe('historial', () => {
  it('devuelve vacío si el archivo todavía no existe', async () => {
    expect(await readHistory(join(tmpdir(), 'no-existe-jamas.jsonl'))).toEqual([]);
  });

  it('guarda una línea por evaluación y la relee igual', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'idealize-eval-'));
    const ruta = join(dir, 'eval-history.jsonl');

    await appendHistory(ruta, [registro({ overall: 4.2 })]);
    await appendHistory(ruta, [registro({ commit: 'def5678', overall: 3.9 })]);

    const leido = await readHistory(ruta);
    expect(leido.map((record) => record.overall)).toEqual([4.2, 3.9]);
    expect((await readFile(ruta, 'utf8')).trim().split('\n')).toHaveLength(2);
  });

  it('no escribe nada si no hay registros', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'idealize-eval-'));
    const ruta = join(dir, 'eval-history.jsonl');
    await appendHistory(ruta, []);
    expect(await readHistory(ruta)).toEqual([]);
  });
});

describe('prompt de T4', () => {
  const input = () =>
    t4AgentEval.buildInput({
      evaluatedAgentId: 'A3_APIDESIGNER',
      caseId: 'rotacion-soporte',
      rawIdea: 'Organizar los turnos de soporte del equipo',
      context: { entidades: ['rotacion'] },
      output: { endpoints: [] },
    });

  it('le da la rúbrica con sus anclas', () => {
    const contenido = t4AgentEval.renderUserContent(input());
    expect(contenido).toContain('autorizacion-explicita');
    expect(contenido).toContain('**1**:');
    expect(contenido).toContain('**5**:');
  });

  it('le da la idea original, que es contra lo que se juzga', () => {
    expect(t4AgentEval.renderUserContent(input())).toContain('turnos de soporte');
  });

  it('parte del 3 y no del 5, para que el juez no sea complaciente', () => {
    expect(t4AgentEval.stablePrefix).toContain('El 3 es el punto de partida');
  });

  it('exige evidencia citada de la salida concreta', () => {
    expect(t4AgentEval.stablePrefix).toContain('cita la salida concreta');
  });
});
