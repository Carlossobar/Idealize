/**
 * Corrida de punta a punta, sin la app: las ocho etapas con modelos reales.
 *
 *   LLM_PROVIDER=foundry-agents IDEALIZE_FOUNDRY_PROJECT_ENDPOINT=... \
 *     pnpm --filter @idealize/agents e2e:run [carpeta-de-salida]
 *
 * Sirve de prueba de humo después de publicar los agentes (ID-203) o de
 * cambiar de proveedor. Aprueba cada gate sin mirar y responde cada bloqueante
 * con la primera respuesta sugerida, así que mide costo, latencia y que el
 * grafo llegue al final; no la calidad de las decisiones.
 *
 * Gasta presupuesto de verdad (unos pocos dólares por corrida). Deja en la
 * carpeta de salida el estado final y el libro de costos de la corrida.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CostLedger, LlmRouter, createTransport, loadRouterConfig } from '@idealize/llm';
import {
  Command,
  INTERRUPT,
  MemorySaver,
  buildIdealizeGraph,
  isInterrupted,
} from '@idealize/graph';
import type { GateDecision, GateRequest } from '@idealize/graph';
import { createInitialProjectState } from '@idealize/schemas';
import { LlmStageExecution } from '../src/index.js';

const IDEA = {
  title: 'Préstamo de herramientas entre vecinos',
  rawIdea: [
    'Quiero una app para que los vecinos de un edificio compartan herramientas.',
    'Cada vecino publica lo que tiene, otros piden prestado con fechas y el dueño aprueba.',
    'La administración del edificio quiere ver un resumen mensual de préstamos.',
    'Si algo se devuelve dañado, que quede registrado.',
  ].join(' '),
};

const USER_ID = randomUUID();
const runId = randomUUID();
const salida = process.argv[2] ?? join('/tmp', `idealize-e2e-${runId}`);

const routerConfig = loadRouterConfig();
const ledger = new CostLedger(runId, 2_000_000);
const router = new LlmRouter(createTransport(), routerConfig, ledger);
const graph = buildIdealizeGraph({
  execution: new LlmStageExecution(router),
  checkpointer: new MemorySaver(),
});
const config = { configurable: { thread_id: runId } };

function decidir(request: GateRequest): GateDecision {
  if (request.type === 'answer-blockers') {
    const answers = Object.fromEntries(
      request.questions.map((q) => [
        q.id,
        q.suggestedAnswers[0] ??
          q.fallbackAssumption ??
          'Lo más simple que sirva para un MVP; déjalo como supuesto.',
      ]),
    );
    return { type: 'answers', answers, by: USER_ID };
  }
  return { type: 'approve', by: USER_ID };
}

const inicio = Date.now();
let values: unknown = await graph.invoke(
  createInitialProjectState({
    projectId: randomUUID(),
    runId,
    title: IDEA.title,
    rawIdea: IDEA.rawIdea,
    createdBy: USER_ID,
  }),
  config,
);

while (isInterrupted<GateRequest>(values)) {
  const request = values[INTERRUPT][0]?.value;
  if (request === undefined) throw new Error('La interrupción no trae petición de gate');
  const minutos = ((Date.now() - inicio) / 60_000).toFixed(1);
  const detalle =
    request.type === 'answer-blockers' ? ` (${request.questions.length} bloqueantes)` : '';
  console.log(`[${minutos} min] gate ${request.type} en ${request.stage}${detalle}`);
  values = await graph.invoke(new Command({ resume: decidir(request) }), config);
}

await mkdir(salida, { recursive: true });
await writeFile(join(salida, 'estado-final.json'), JSON.stringify(values, null, 2));
await writeFile(join(salida, 'libro-de-costos.json'), JSON.stringify(ledger.snapshot(), null, 2));

console.log(`\nCorrida ${runId} terminada en ${((Date.now() - inicio) / 60_000).toFixed(1)} min.`);
console.log(ledger.formatBreakdown());
console.log(`\nSalida en ${salida}`);
