/**
 * Corrida de punta a punta, sin la app: las nueve etapas con modelos reales.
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
 * carpeta de salida el estado final y el libro de costos, aunque la corrida
 * falle. Los errores de salida de los agentes van a IDEALIZE_AGENT_ERROR_LOG
 * o, si no está definida, a `errores-agentes.jsonl` en la misma carpeta.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CostLedger,
  JsonlAgentErrorLog,
  LlmRouter,
  createTransport,
  loadRouterConfig,
} from '@idealize/llm';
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
const errorLog = new JsonlAgentErrorLog(
  process.env['IDEALIZE_AGENT_ERROR_LOG'] || join(salida, 'errores-agentes.jsonl'),
  { provider: process.env['LLM_PROVIDER'] || 'anthropic' },
);
const router = new LlmRouter(createTransport(), routerConfig, ledger, errorLog);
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
const minutos = () => ((Date.now() - inicio) / 60_000).toFixed(1);
let values: unknown = null;
let fallo: unknown = null;

try {
  values = await graph.invoke(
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
    const detalle =
      request.type === 'answer-blockers' ? ` (${request.questions.length} bloqueantes)` : '';
    console.log(`[${minutos()} min] gate ${request.type} en ${request.stage}${detalle}`);
    values = await graph.invoke(new Command({ resume: decidir(request) }), config);
  }
} catch (error) {
  fallo = error;
}

// El libro se guarda aunque la corrida falle: los tokens ya se gastaron.
await mkdir(salida, { recursive: true });
await writeFile(join(salida, 'estado-final.json'), JSON.stringify(values, null, 2));
await writeFile(join(salida, 'libro-de-costos.json'), JSON.stringify(ledger.snapshot(), null, 2));

console.log(`\nCorrida ${runId} ${fallo ? 'falló' : 'terminada'} en ${minutos()} min.`);
console.log(ledger.formatBreakdown());
console.log(`\nSalida en ${salida}`);

if (fallo) {
  console.error(fallo);
  process.exit(1);
}
