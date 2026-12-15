import {
  CostLedger,
  LlmRouter,
  createAgentErrorLog,
  createTransport,
  loadRouterConfig,
} from '@idealize/llm';
import type { LlmTransport } from '@idealize/llm';
import { LlmStageExecution } from '../execution.js';
import { randomUUID } from 'node:crypto';
import { askCopilot, type Copilot } from '../copilot/copilot.js';
import { suggestTitle, writeSourceBrief, type SourceAssistants } from '../sources/sources.js';
import { DemoTransport, type DemoCase } from './demo-transport.js';

/**
 * De dónde salen las respuestas de los agentes.
 *
 * - `vertex`: Gemini en Google Cloud Vertex AI, con `LLM_PROVIDER=vertex`.
 * - `foundry`: Claude en Microsoft Foundry (ADR 0002), con `LLM_PROVIDER=foundry`.
 * - `anthropic`: Claude por la API de Anthropic, si hay `ANTHROPIC_API_KEY`.
 * - `demo`: el golden set, sin llave ni gasto. Es lo que corre un equipo recién
 *   clonado: el MVP funciona antes de que nadie tenga credenciales.
 */
export type LlmMode = 'vertex' | 'foundry' | 'anthropic' | 'demo';

export function llmModeFromEnv(env: Record<string, string | undefined> = process.env): LlmMode {
  if (env['LLM_PROVIDER'] === 'vertex') return 'vertex';
  // `foundry-agents` también es Foundry: `createTransport` elige cuál de los dos.
  if (env['LLM_PROVIDER'] === 'foundry' || env['LLM_PROVIDER'] === 'foundry-agents') {
    return 'foundry';
  }
  if (env['LLM_PROVIDER'] === 'demo') return 'demo';
  return env['ANTHROPIC_API_KEY'] ? 'anthropic' : 'demo';
}

export interface ExecutionFactory {
  mode: LlmMode;
  /** Casos del golden set disponibles como ideas de ejemplo. Vacío fuera del modo demo. */
  demoCases: readonly DemoCase[];
  /** Una ejecución por corrida: el libro de costos es de la corrida, no del proceso. */
  forRun(runId: string): LlmStageExecution;
  /**
   * El copiloto, sobre el mismo transporte y la misma configuración. Cada
   * pregunta lleva su propio libro de costos: no pertenece a ninguna corrida,
   * y el tope por corrida sirve igual como freno a una pregunta desbocada.
   */
  copilot: Copilot;
  /** Título del proyecto (C2) y brief de fuentes (S1), con el mismo transporte. */
  sources: SourceAssistants;
}

export function stageExecutionFromEnv(
  env: Record<string, string | undefined> = process.env,
): ExecutionFactory {
  const mode = llmModeFromEnv(env);
  const config = loadRouterConfig(env);
  const demo = mode === 'demo' ? new DemoTransport({ delayMs: 800 }) : null;
  const transport: LlmTransport = demo ?? createTransport(env);
  // Con IDEALIZE_AGENT_ERROR_LOG, cada salida fallida queda anotada para aprender de ella.
  const errorLog = createAgentErrorLog(env, { provider: mode });

  /** Un router por llamada: cada una lleva su propio libro de costos, como el copiloto. */
  const routerSuelto = () =>
    new LlmRouter(
      transport,
      config,
      new CostLedger(randomUUID(), config.tokenBudgetPerRun),
      errorLog,
    );

  return {
    mode,
    demoCases: demo?.cases ?? [],
    forRun: (runId) =>
      new LlmStageExecution(
        new LlmRouter(transport, config, new CostLedger(runId, config.tokenBudgetPerRun), errorLog),
      ),
    copilot: {
      ask: (input) =>
        askCopilot(
          new LlmRouter(
            transport,
            config,
            new CostLedger(randomUUID(), config.tokenBudgetPerRun),
            errorLog,
          ),
          input,
        ),
    },
    sources: {
      suggestTitle: (rawIdea) => suggestTitle(routerSuelto(), rawIdea),
      writeBrief: (input) => writeSourceBrief(routerSuelto(), input),
    },
  };
}
