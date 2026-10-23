import { z } from 'zod';
import { FoundryTransport, loadFoundryConfig } from './foundry.js';
import { FoundryAgentTransport, loadFoundryAgentsConfig } from './foundry-agents.js';
import { AnthropicTransport, type LlmTransport } from './transport.js';

/**
 * Proveedor de los modelos. `foundry-agents` es el destino en Azure: los
 * agentes publicados en Foundry Agent Service (ADR 0004). `foundry` llama
 * directo a los despliegues de Claude (ADR 0002) y queda de respaldo dentro de
 * Azure; `anthropic` es el respaldo fuera de Azure y el valor por defecto en
 * local.
 */
export const LlmProvider = z.enum(['anthropic', 'foundry', 'foundry-agents']);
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
    case 'anthropic':
      return new AnthropicTransport();
  }
}
