/**
 * T4 AgentEval (ID-23).
 *
 *   pnpm --filter @idealize/testing eval            # evalúa y compara con el historial
 *   pnpm --filter @idealize/testing eval --record   # además guarda el puntaje del commit
 *
 * Puntúa las salidas del golden set contra la rúbrica de cada agente y falla si
 * alguno cae bajo su umbral, o si baja respecto del último commit evaluado. El
 * juez corre en Opus: evaluar mal es peor que no evaluar.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { CostLedger, LlmRouter, createTransport, loadRouterConfig } from '@idealize/llm';
import { a6DocWriter } from '@idealize/agents';
import {
  AgentFeedback,
  ProjectState,
  createInitialProjectState,
  type AgentId,
} from '@idealize/schemas';
import {
  appendHistory,
  checkThresholds,
  detectRegressions,
  formatVerdicts,
  judge,
  missingCriteria,
  readHistory,
  rubricFor,
  weightedScore,
  type EvalRecord,
} from '../src/index.js';

const ejecutar = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GOLDEN = join(REPO_ROOT, 'packages', 'agents', 'test', 'golden');
const HISTORIAL = join(REPO_ROOT, 'packages', 'testing', 'eval-history.jsonl');

/** Qué salidas del golden se evalúan, y con qué contexto las produjo su agente. */
const EVALUACIONES: { agentId: AgentId; carpeta: string; caseId: string; contexto: string[] }[] = [
  { agentId: 'A1_DISCOVERY', carpeta: 'a1', caseId: 'rotacion-soporte', contexto: [] },
  { agentId: 'A1_DISCOVERY', carpeta: 'a1', caseId: 'taller-repuestos', contexto: [] },
  { agentId: 'A2_DATAMODEL', carpeta: 'a2', caseId: 'rotacion-soporte', contexto: ['a1'] },
  { agentId: 'A3_APIDESIGNER', carpeta: 'a3', caseId: 'rotacion-soporte', contexto: ['a1', 'a2'] },
  {
    agentId: 'A4_UXDESIGNER',
    carpeta: 'a4',
    caseId: 'rotacion-soporte',
    contexto: ['a1', 'a2', 'a3'],
  },
  {
    agentId: 'A5_ARCHITECT',
    carpeta: 'a5',
    caseId: 'rotacion-soporte',
    contexto: ['a1', 'a2', 'a3', 'a4'],
  },
  {
    agentId: 'A6_DOCWRITER',
    carpeta: 'a6',
    caseId: 'rotacion-soporte',
    contexto: ['a1', 'a2', 'a3', 'a4', 'a5'],
  },
];

const leerJson = async (ruta: string): Promise<unknown> =>
  JSON.parse(await readFile(ruta, 'utf8')) as unknown;

const salida = (carpeta: string, caseId: string) =>
  leerJson(join(GOLDEN, carpeta, `${caseId}.output.json`));

/**
 * A6 devuelve la narrativa, pero lo que lee la IA externa —y lo que se juzga—
 * son los documentos armados con ella y las secciones aprobadas del caso.
 */
async function documentosDeA6(caseId: string, narrativa: unknown): Promise<unknown> {
  const entrada = (await leerJson(join(GOLDEN, 'a1', `${caseId}.input.json`))) as {
    title: string;
    rawIdea: string;
  };
  const base = createInitialProjectState({
    projectId: randomUUID(),
    runId: randomUUID(),
    title: entrada.title,
    rawIdea: entrada.rawIdea,
    createdBy: randomUUID(),
  });
  const aprobada = async (carpeta: string, producedBy: AgentId) => ({
    value: await salida(carpeta, caseId),
    provenance: {
      producedBy,
      runId: base.meta.runId,
      at: base.meta.createdAt,
      editedByHuman: false,
      editedBy: null,
    },
  });
  const state = ProjectState.parse({
    ...base,
    discovery: await aprobada('a1', 'A1_DISCOVERY'),
    dataModel: await aprobada('a2', 'A2_DATAMODEL'),
    apiSpec: await aprobada('a3', 'A3_APIDESIGNER'),
    uxSpec: await aprobada('a4', 'A4_UXDESIGNER'),
    architecture: await aprobada('a5', 'A5_ARCHITECT'),
  });

  const input = a6DocWriter.buildInput(state, AgentFeedback.parse({}));
  return a6DocWriter.assemble!(a6DocWriter.contract.output.parse(narrativa), input);
}

async function commitActual(): Promise<string> {
  const { stdout } = await ejecutar('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT });
  return stdout.trim();
}

async function main(): Promise<void> {
  const guardar = process.argv.includes('--record');
  const commit = await commitActual();
  const at = new Date().toISOString();

  const config = loadRouterConfig();
  const ledger = new CostLedger(randomUUID(), config.tokenBudgetPerRun);
  const router = new LlmRouter(createTransport(), config, ledger);

  console.log(`T4 sobre ${EVALUACIONES.length} salidas del golden set (commit ${commit}).\n`);

  const records: EvalRecord[] = [];

  for (const evaluacion of EVALUACIONES) {
    const entrada = (await leerJson(
      join(GOLDEN, 'a1', `${evaluacion.caseId}.input.json`),
    )) as { rawIdea: string };

    const contexto: Record<string, unknown> = {};
    for (const carpeta of evaluacion.contexto) {
      contexto[carpeta] = await salida(carpeta, evaluacion.caseId);
    }

    const veredicto = await judge(router, {
      evaluatedAgentId: evaluacion.agentId,
      caseId: evaluacion.caseId,
      rawIdea: entrada.rawIdea,
      context: contexto,
      output:
        evaluacion.agentId === 'A6_DOCWRITER'
          ? await documentosDeA6(
              evaluacion.caseId,
              await salida(evaluacion.carpeta, evaluacion.caseId),
            )
          : await salida(evaluacion.carpeta, evaluacion.caseId),
    });

    const rubrica = rubricFor(evaluacion.agentId);
    const faltantes = missingCriteria(rubrica, veredicto.scores);
    if (faltantes.length > 0) {
      console.warn(`  aviso: ${evaluacion.agentId} sin puntaje en ${faltantes.join(', ')}`);
    }

    const overall = weightedScore(rubrica, veredicto.scores);
    records.push({
      commit,
      at,
      agentId: evaluacion.agentId,
      caseId: evaluacion.caseId,
      overall,
      scores: veredicto.scores.map((score) => ({
        criterionId: score.criterionId,
        score: score.score,
      })),
    });

    console.log(`${evaluacion.agentId} · ${evaluacion.caseId}: ${overall.toFixed(2)}`);
    console.log(`  ${veredicto.headline}`);
    for (const score of veredicto.scores) {
      console.log(`    ${score.score}  ${score.criterionId}: ${score.justification}`);
    }
    console.log('');
  }

  const veredictos = checkThresholds(records);
  console.log(formatVerdicts(veredictos));

  const historial = await readHistory(HISTORIAL);
  const regresiones = detectRegressions(historial, records);
  if (regresiones.length > 0) {
    console.error('\nCaídas respecto del último commit evaluado:');
    for (const regresion of regresiones) {
      console.error(
        `  ${regresion.agentId}: ${regresion.previous.toFixed(2)} → ${regresion.current.toFixed(2)} (${regresion.delta.toFixed(2)})`,
      );
    }
  }

  if (guardar) {
    await appendHistory(HISTORIAL, records);
    console.log(`\nPuntajes del commit ${commit} guardados en el historial.`);
  }

  console.log(`\n${ledger.formatBreakdown()}`);

  if (veredictos.some((veredicto) => !veredicto.passed) || regresiones.length > 0) {
    process.exitCode = 1;
  }
}

await main();
