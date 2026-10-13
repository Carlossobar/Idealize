import { z } from 'zod';
import { FoundryTransport, loadFoundryConfig } from './foundry.js';
import { AnthropicTransport, type LlmTransport } from './transport.js';

/**
 * Proveedor de los modelos. `foundry` es el destino en Azure (ADR 0002);
 * `anthropic` queda como respaldo y es el valor por defecto en local.
 */
export const LlmProvider = z.enum(['anthropic', 'foundry']);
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

  return provider.data === 'foundry'
    ? new FoundryTransport(loadFoundryConfig(env))
    : new AnthropicTransport();
}
