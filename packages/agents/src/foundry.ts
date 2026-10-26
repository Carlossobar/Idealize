import type { AgentId, ModelId } from '@idealize/schemas';
import {
  foundryAgentName,
  promptAgentDefinition,
  type PromptAgentDefinition,
  type RouterConfig,
} from '@idealize/llm';
import { SPECIALISTS } from './registry.js';
import { v1Consistency } from './validators/v1-consistency.js';
import { v2BlockingGate } from './validators/v2-blocking.js';

/** Agentes que la app invoca y que por eso se publican en Foundry (ADR 0004). */
const PUBLICADOS = [...Object.values(SPECIALISTS), v1Consistency, v2BlockingGate];

export interface FoundryAgentSpec {
  agentId: AgentId;
  name: string;
  description: string;
  definition: PromptAgentDefinition;
}

/**
 * Definiciones de los agentes de Idealize para Foundry Agent Service, armadas
 * desde el código: el modelo sale de la ruta del agente, las instrucciones de
 * su prefijo estable y el formato de salida de su contrato. El repositorio es
 * la fuente de verdad; lo que se cambie a mano en el portal se pisa en la
 * siguiente publicación.
 *
 * @param deploymentFor Nombre del despliegue de cada modelo en el proyecto.
 */
export function foundryAgentSpecs(
  config: RouterConfig,
  deploymentFor: (model: ModelId) => string,
): FoundryAgentSpec[] {
  return PUBLICADOS.map((agent) => {
    const agentId = agent.contract.id;
    const route = config.routes[agentId];
    if (!route) throw new Error(`No hay ruta configurada para ${agentId}`);

    return {
      agentId,
      name: foundryAgentName(agentId),
      description: agent.contract.description,
      definition: promptAgentDefinition({
        deployment: deploymentFor(route.model),
        instructions: agent.stablePrefix,
        effort: route.effort,
        outputName: agentId,
        outputSchema: agent.contract.output,
      }),
    };
  });
}
