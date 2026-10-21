import { CostLedger, LlmRouter, createTransport, loadRouterConfig } from '@idealize/llm';
import type { LlmTransport } from '@idealize/llm';
import { LlmStageExecution } from '../execution.js';
import { randomUUID } from 'node:crypto';
import { askCopilot, type Copilot } from '../copilot/copilot.js';
import { DemoTransport, type DemoCase } from './demo-transport.js';

/**
 * De dónde salen las respuestas de los agentes.
 *
 * - `foundry`: Claude en Microsoft Foundry (ADR 0002), con `LLM_PROVIDER=foundry`.
 * - `anthropic`: Claude por la API de Anthropic, si hay `ANTHROPIC_API_KEY`.
 * - `demo`: el golden set, sin llave ni gasto. Es lo que corre un equipo recién
 *   clonado: el MVP funciona antes de que nadie tenga credenciales.
 */
export type LlmMode = 'foundry' | 'anthropic' | 'demo';

export function llmModeFromEnv(env: Record<string, string | undefined> = process.env): LlmMode {
  if (env['LLM_PROVIDER'] === 'foundry') return 'foundry';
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
}

export function stageExecutionFromEnv(
  env: Record<string, string | undefined> = process.env,
): ExecutionFactory {
  const mode = llmModeFromEnv(env);
  const config = loadRouterConfig(env);
  const demo = mode === 'demo' ? new DemoTransport({ delayMs: 800 }) : null;
  const transport: LlmTransport = demo ?? createTransport(env);

  return {
    mode,
    demoCases: demo?.cases ?? [],
    forRun: (runId) =>
      new LlmStageExecution(
        new LlmRouter(transport, config, new CostLedger(runId, config.tokenBudgetPerRun)),
      ),
    copilot: {
      ask: (input) =>
        askCopilot(
          new LlmRouter(transport, config, new CostLedger(randomUUID(), config.tokenBudgetPerRun)),
          input,
        ),
    },
  };
}
