import { z } from 'zod';
import { FoundryTransport, loadFoundryConfig } from './foundry.js';
import { FoundryAgentTransport, loadFoundryAgentsConfig } from './foundry-agents.js';
import { AnthropicTransport, type LlmTransport } from './transport.js';
import { VertexTransport, loadVertexConfig } from './vertex.js';

/**
 * Proveedor de los modelos. `foundry` es el destino en Azure: llama directo a
 * los despliegues de Claude con la Messages API, que obliga la salida al
 * schema y cachea el prefijo (ADR 0002 y ADR 0004, plan C). `anthropic` es el
 * respaldo fuera de Azure y el valor por defecto en local.
 *
 * `vertex` usa Gemini en Google Cloud Vertex AI con ADC.
 *
 * `foundry-agents` invoca a los agentes publicados en Foundry Agent Service.
 * Queda solo para pruebas: por esa vía el schema es una sugerencia y no hay
 * caché, y en las corridas de punta a punta eso tumbó etapas (ADR 0004).
 */
export const LlmProvider = z.enum(['anthropic', 'foundry', 'foundry-agents', 'vertex']);
export type LlmProvider = z.infer<typeof LlmProvider>;

/** Elige el transporte según `LLM_PROVIDER`, sin tocar código. */
export function createTransport(
  env: Record<string, string | undefined> = process.env,
): LlmTransport {
  const raw = env['LLM_PROVIDER'] || 'anthropic';
  const provider = LlmProvider.safeParse(raw);
  if (!provider.success) {
    throw new Error(
      `LLM_PROVIDER="${raw}" no es un proveedor válido. Opciones: ${LlmProvider.options.join(', ')}`,
    );
  }

  switch (provider.data) {
    case 'foundry-agents':
      return new FoundryAgentTransport(loadFoundryAgentsConfig(env));
    case 'foundry':
      return new FoundryTransport(loadFoundryConfig(env));
    case 'vertex':
      return new VertexTransport(loadVertexConfig(env));
    case 'anthropic':
      return new AnthropicTransport();
  }
}
