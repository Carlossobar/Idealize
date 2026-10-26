import { AnthropicFoundry } from '@anthropic-ai/foundry-sdk';
import { DefaultAzureCredential, getBearerTokenProvider } from '@azure/identity';
import { z } from 'zod';
import { ModelId } from '@idealize/schemas';
import { AnthropicTransport, type MessagesStreamClient } from './transport.js';

/** Scope de Entra ID que acepta el endpoint de Claude en Foundry. */
export const FOUNDRY_TOKEN_SCOPE = 'https://ai.azure.com/.default';

export const FoundryConfig = z.object({
  /** Recurso de Foundry, p. ej. `idealize-dev.services.ai.azure.com`. */
  resource: z.string().min(1),
  /**
   * Nombre del despliegue por modelo. En Foundry el campo `model` de la
   * petición es el nombre del despliegue, no el id del modelo. Si un modelo
   * no aparece acá, se asume que el despliegue se llama igual que el modelo.
   */
  deployments: z.partialRecord(ModelId, z.string().min(1)).default({}),
  /**
   * Solo para desarrollo local. En Azure se usa la identidad administrada
   * vía `DefaultAzureCredential` y esto queda vacío.
   */
  apiKey: z.string().min(1).optional(),
});

export type FoundryConfig = z.infer<typeof FoundryConfig>;

/** `claude-haiku-4-5` → `IDEALIZE_FOUNDRY_DEPLOYMENT_CLAUDE_HAIKU_4_5`. */
export const deploymentEnvVar = (model: ModelId): string =>
  `IDEALIZE_FOUNDRY_DEPLOYMENT_${model.toUpperCase().replaceAll('-', '_')}`;

/**
 * Lee la configuración de Foundry del entorno. Igual que con los modelos del
 * router, un recurso faltante falla al arrancar y no en la primera llamada.
 */
export function loadFoundryConfig(
  env: Record<string, string | undefined> = process.env,
): FoundryConfig {
  const resource = env['ANTHROPIC_FOUNDRY_RESOURCE'];
  if (!resource) {
    throw new Error('LLM_PROVIDER=foundry requiere ANTHROPIC_FOUNDRY_RESOURCE');
  }

  const deployments: Partial<Record<ModelId, string>> = {};
  for (const model of ModelId.options) {
    const name = env[deploymentEnvVar(model)];
    if (name) deployments[model] = name;
  }

  return FoundryConfig.parse({
    resource,
    deployments,
    ...(env['ANTHROPIC_FOUNDRY_API_KEY'] ? { apiKey: env['ANTHROPIC_FOUNDRY_API_KEY'] } : {}),
  });
}

export const deploymentFor = (config: FoundryConfig, model: ModelId): string =>
  config.deployments[model] ?? model;

function createFoundryClient(config: FoundryConfig): AnthropicFoundry {
  if (config.apiKey) {
    return new AnthropicFoundry({ apiKey: config.apiKey, resource: config.resource });
  }
  // En Container Apps resuelve la identidad administrada; en local, `az login`.
  const azureADTokenProvider = getBearerTokenProvider(
    new DefaultAzureCredential(),
    FOUNDRY_TOKEN_SCOPE,
  );
  return new AnthropicFoundry({ azureADTokenProvider, resource: config.resource });
}

/**
 * Claude servido desde Microsoft Foundry. El cuerpo de la petición es el mismo
 * que en la API de Anthropic (caché, salida estructurada, esfuerzo); solo
 * cambian el cliente, la autenticación y el nombre del modelo.
 *
 * Foundry no tiene Batch API, así que el runner del golden set sigue en
 * `AnthropicBatchTransport` (ver docs/adr/0002).
 */
export class FoundryTransport extends AnthropicTransport {
  constructor(config: FoundryConfig, client?: MessagesStreamClient) {
    super(client ?? createFoundryClient(config), (model) => deploymentFor(config, model));
  }
}
