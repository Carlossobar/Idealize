import { appendFile, readFile } from 'node:fs/promises';
import type { AgentId, CriterionScore } from '@idealize/schemas';
import { DEFAULT_THRESHOLDS, type Criterion } from './rubric.js';

/** Puntaje de un agente sobre un caso, tal como se guarda en el historial. */
export interface EvalRecord {
  /** Commit sobre el que se evaluó. Es lo que hace comparable la serie. */
  commit: string;
  at: string;
  agentId: AgentId;
  caseId: string;
  /** Promedio ponderado recalculado acá, no el que dijo el juez. */
  overall: number;
  scores: { criterionId: string; score: number }[];
}

/**
 * Promedio ponderado de la rúbrica.
 *
 * Se recalcula en vez de confiar en el `overall` del juez: un modelo que
 * puntúa bien criterio por criterio igual se equivoca al promediar, y ese
 * número es el que decide si el CI pasa.
 */
export function weightedScore(
  rubric: readonly Criterion[],
  scores: readonly CriterionScore[],
): number {
  const porId = new Map(scores.map((score) => [score.criterionId, score.score]));

  let acumulado = 0;
  let pesoTotal = 0;
  for (const criterio of rubric) {
    const puntaje = porId.get(criterio.id);
    if (puntaje === undefined) continue;
    acumulado += puntaje * criterio.weight;
    pesoTotal += criterio.weight;
  }

  if (pesoTotal === 0) throw new Error('El juez no puntuó ningún criterio de la rúbrica.');
  return Number((acumulado / pesoTotal).toFixed(2));
}

/** Criterios de la rúbrica que el juez no puntuó. */
export function missingCriteria(
  rubric: readonly Criterion[],
  scores: readonly CriterionScore[],
): string[] {
  const puntuados = new Set(scores.map((score) => score.criterionId));
  return rubric.filter((criterio) => !puntuados.has(criterio.id)).map((criterio) => criterio.id);
}

export interface ThresholdVerdict {
  agentId: AgentId;
  /** Promedio del agente sobre todos los casos evaluados. */
  average: number;
  threshold: number;
  passed: boolean;
  /** Casos que arrastran el promedio hacia abajo, de peor a mejor. */
  worstCases: { caseId: string; overall: number }[];
}

/** Verifica cada agente contra su umbral. Es lo que decide si el CI falla. */
export function checkThresholds(
  records: readonly EvalRecord[],
  thresholds: Partial<Record<AgentId, number>> = DEFAULT_THRESHOLDS,
): ThresholdVerdict[] {
  const porAgente = new Map<AgentId, EvalRecord[]>();
  for (const record of records) {
    porAgente.set(record.agentId, [...(porAgente.get(record.agentId) ?? []), record]);
  }

  return [...porAgente.entries()].map(([agentId, delAgente]) => {
    const average = Number(
      (delAgente.reduce((total, r) => total + r.overall, 0) / delAgente.length).toFixed(2),
    );
    const threshold = thresholds[agentId] ?? 3.5;

    return {
      agentId,
      average,
      threshold,
      passed: average >= threshold,
      worstCases: [...delAgente]
        .sort((a, b) => a.overall - b.overall)
        .slice(0, 3)
        .map((record) => ({ caseId: record.caseId, overall: record.overall })),
    };
  });
}

export interface Regression {
  agentId: AgentId;
  previous: number;
  current: number;
  delta: number;
}

/**
 * Caídas respecto del último commit evaluado.
 *
 * El umbral absoluto no basta: un agente que baja de 4.6 a 3.6 sigue pasando y
 * acaba de perder un punto entero. `tolerance` deja pasar el ruido propio de un
 * juez LLM, que no puntúa idéntico dos veces.
 */
export function detectRegressions(
  history: readonly EvalRecord[],
  current: readonly EvalRecord[],
  tolerance = 0.3,
): Regression[] {
  const anteriores = promedioDelUltimoCommit(history, current);
  const actuales = promedioPorAgente(current);

  const salidas: Regression[] = [];
  for (const [agentId, actual] of actuales) {
    const previo = anteriores.get(agentId);
    if (previo === undefined) continue;
    const delta = Number((actual - previo).toFixed(2));
    if (delta < -tolerance) salidas.push({ agentId, previous: previo, current: actual, delta });
  }
  return salidas;
}

function promedioPorAgente(records: readonly EvalRecord[]): Map<AgentId, number> {
  const suma = new Map<AgentId, { total: number; n: number }>();
  for (const record of records) {
    const actual = suma.get(record.agentId) ?? { total: 0, n: 0 };
    suma.set(record.agentId, { total: actual.total + record.overall, n: actual.n + 1 });
  }
  return new Map(
    [...suma.entries()].map(([agentId, { total, n }]) => [
      agentId,
      Number((total / n).toFixed(2)),
    ]),
  );
}

/** Promedios del commit evaluado más reciente que no sea el actual. */
function promedioDelUltimoCommit(
  history: readonly EvalRecord[],
  current: readonly EvalRecord[],
): Map<AgentId, number> {
  const commitActual = current[0]?.commit;
  const previos = history.filter((record) => record.commit !== commitActual);
  if (previos.length === 0) return new Map();

  const ultimo = previos.reduce((masReciente, record) =>
    record.at > masReciente.at ? record : masReciente,
  );
  return promedioPorAgente(previos.filter((record) => record.commit === ultimo.commit));
}

/** Historial en JSONL: una línea por evaluación, apto para `git diff`. */
export async function readHistory(path: string): Promise<EvalRecord[]> {
  let contenido: string;
  try {
    contenido = await readFile(path, 'utf8');
  } catch {
    return [];
  }

  return contenido
    .split('\n')
    .filter((linea) => linea.trim() !== '')
    .map((linea) => JSON.parse(linea) as EvalRecord);
}

export async function appendHistory(path: string, records: readonly EvalRecord[]): Promise<void> {
  if (records.length === 0) return;
  await appendFile(path, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8');
}

/** Tabla legible con el resultado por agente. */
export function formatVerdicts(verdicts: readonly ThresholdVerdict[]): string {
  const lineas = ['Agente               Puntaje  Umbral  Resultado'];
  for (const verdict of verdicts) {
    lineas.push(
      [
        verdict.agentId.padEnd(20),
        verdict.average.toFixed(2).padStart(7),
        verdict.threshold.toFixed(2).padStart(8),
        verdict.passed ? '  ok' : '  BAJO EL UMBRAL',
      ].join(''),
    );
  }
  return lineas.join('\n');
}
