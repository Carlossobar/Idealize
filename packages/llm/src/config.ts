import { z } from 'zod';
import { AGENT_CONTRACTS, AgentId, EffortLevel, ModelId } from '@idealize/schemas';

export const VERTEX_DEFAULT_MODEL = 'gemini-3.8-flash';

/**
 * Configuración de ruteo por agente. El punto de ID-11 es que esto venga de
 * configuración y no esté escrito dentro de cada nodo del grafo: cambiar A5 de
 * Opus a Sonnet para ahorrar presupuesto no debe requerir tocar código.
 */
export const AgentRouteConfig = z.object({
  model: ModelId,
  effort: EffortLevel.default('high'),
  maxTokens: z.number().int().min(1).max(64_000).default(64_000),
});

export const RouterConfig = z.object({
  /** Ruta por agente. Se completa con los valores por defecto del contrato. */
  routes: z.record(AgentId, AgentRouteConfig),
  /** Tope duro de tokens por corrida. Al superarlo el router deja de llamar. */
  tokenBudgetPerRun: z.number().int().min(1_000).default(500_000),
  /** Prompt caching explícito de Anthropic/Foundry; Vertex AI ignora esta opción. */
  promptCachingEnabled: z.boolean().default(true),
});

export type AgentRouteConfig = z.infer<typeof AgentRouteConfig>;
export type RouterConfig = z.infer<typeof RouterConfig>;

/** Ruteo por defecto: el modelo, el esfuerzo y el tope que cada contrato declara. */
export function defaultRoutes(): Record<AgentId, AgentRouteConfig> {
  const entries = Object.values(AGENT_CONTRACTS).map((contract) => [
    contract.id,
    AgentRouteConfig.parse({
      model: contract.defaultModel,
      effort: contract.defaultEffort,
      maxTokens: contract.defaultMaxTokens,
    }),
  ]);
  return Object.fromEntries(entries) as Record<AgentId, AgentRouteConfig>;
}

/**
 * Lee overrides desde el entorno con el patrón `IDEALIZE_MODEL_<AGENT_ID>`,
 * p. ej. `IDEALIZE_MODEL_A5_ARCHITECT=claude-sonnet-5`. Un id de modelo
 * inválido falla acá, al arrancar, y no a mitad de una corrida.
 */
export function loadRouterConfig(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<RouterConfig> = {},
): RouterConfig {
  const routes = defaultRoutes();
  const provider = env['LLM_PROVIDER'] || 'anthropic';

  if (provider === 'vertex') {
    for (const agentId of AgentId.options) {
      routes[agentId] = { ...routes[agentId], model: VERTEX_DEFAULT_MODEL };
    }
  }

  for (const agentId of AgentId.options) {
    const raw = env[`IDEALIZE_MODEL_${agentId}`];
    if (raw === undefined || raw === '') continue;
    const model = ModelId.safeParse(raw);
    if (!model.success) {
      throw new Error(
        `IDEALIZE_MODEL_${agentId}="${raw}" no es un modelo válido. Opciones: ${ModelId.options.join(', ')}`,
      );
    }
    if (provider === 'vertex' && model.data !== VERTEX_DEFAULT_MODEL) {
      throw new Error(
        `IDEALIZE_MODEL_${agentId}="${raw}" no es compatible con Vertex AI; usa ${VERTEX_DEFAULT_MODEL}.`,
      );
    }
    if (provider !== 'vertex' && model.data === VERTEX_DEFAULT_MODEL) {
      throw new Error(`IDEALIZE_MODEL_${agentId}="${raw}" requiere LLM_PROVIDER=vertex.`);
    }
    routes[agentId] = { ...routes[agentId], model: model.data };
  }

  // `IDEALIZE_EFFORT_<AGENT_ID>`, p. ej. para volver a `high` un agente cuya
  // calidad baje con `low` sin tocar el contrato.
  for (const agentId of AgentId.options) {
    const raw = env[`IDEALIZE_EFFORT_${agentId}`];
    if (raw === undefined || raw === '') continue;
    const effort = EffortLevel.safeParse(raw);
    if (!effort.success) {
      throw new Error(
        `IDEALIZE_EFFORT_${agentId}="${raw}" no es un esfuerzo válido. Opciones: ${EffortLevel.options.join(', ')}`,
      );
    }
    routes[agentId] = { ...routes[agentId], effort: effort.data };
  }

  // `IDEALIZE_MAX_TOKENS_<AGENT_ID>`, hasta 64.000. Los transportes van por
  // streaming o en segundo plano, así que un tope alto no hace expirar la
  // conexión; solo limita lo que se puede llegar a gastar en una llamada.
  for (const agentId of AgentId.options) {
    const raw = env[`IDEALIZE_MAX_TOKENS_${agentId}`];
    if (raw === undefined || raw === '') continue;
    const maxTokens = AgentRouteConfig.shape.maxTokens.safeParse(Number(raw));
    if (!maxTokens.success) {
      throw new Error(
        `IDEALIZE_MAX_TOKENS_${agentId}="${raw}" no es un tope válido: entero entre 1 y 64000.`,
      );
    }
    routes[agentId] = { ...routes[agentId], maxTokens: maxTokens.data };
  }

  const budgetRaw = env['IDEALIZE_TOKEN_BUDGET_PER_RUN'];

  return RouterConfig.parse({
    routes,
    ...(budgetRaw ? { tokenBudgetPerRun: Number(budgetRaw) } : {}),
    promptCachingEnabled: provider !== 'vertex' && env['IDEALIZE_PROMPT_CACHING'] !== 'false',
    ...overrides,
  });
}
