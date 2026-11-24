import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AnthropicTransport,
  FoundryTransport,
  VertexTransport,
  createTransport,
  deploymentEnvVar,
  loadFoundryConfig,
  type LlmRequest,
  type MessagesStreamClient,
} from '../src/index.js';

/**
 * Cliente falso que guarda el cuerpo de cada `messages.stream` y devuelve una
 * respuesta fija. Sirve de contrato: lo que reciba acá es lo que viajaría al
 * proveedor.
 */
function stubClient() {
  const bodies: Record<string, unknown>[] = [];
  const client = {
    messages: {
      stream: (body: Record<string, unknown>) => {
        bodies.push(body);
        return {
          finalMessage: async () => ({
            parsed_output: { ok: true },
            usage: {
              input_tokens: 10,
              output_tokens: 5,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 1_200,
            },
            stop_reason: 'end_turn',
            stop_details: null,
            model: String(body['model']),
          }),
        };
      },
    },
  } as unknown as MessagesStreamClient;
  return { client, bodies };
}

const request: LlmRequest<z.ZodType> = {
  agentId: 'V1_CONSISTENCY',
  model: 'claude-haiku-4-5',
  maxTokens: 1_000,
  effort: 'low',
  system: [
    { text: 'instrucciones estables', cacheable: true },
    { text: 'nota sin caché', cacheable: false },
  ],
  userContent: 'datos de la corrida',
  outputSchema: z.object({ ok: z.boolean() }),
};

describe('loadFoundryConfig', () => {
  it('exige el recurso de Foundry', () => {
    expect(() => loadFoundryConfig({})).toThrow(/ANTHROPIC_FOUNDRY_RESOURCE/);
  });

  it('lee el nombre de despliegue de cada modelo', () => {
    const config = loadFoundryConfig({
      ANTHROPIC_FOUNDRY_RESOURCE: 'idealize-dev.services.ai.azure.com',
      [deploymentEnvVar('claude-haiku-4-5')]: 'haiku-dev',
    });
    expect(deploymentEnvVar('claude-haiku-4-5')).toBe(
      'IDEALIZE_FOUNDRY_DEPLOYMENT_CLAUDE_HAIKU_4_5',
    );
    expect(config.deployments).toEqual({ 'claude-haiku-4-5': 'haiku-dev' });
    expect(config.apiKey).toBeUndefined();
  });
});

describe('FoundryTransport', () => {
  it('envía el nombre del despliegue en lugar del id del modelo', async () => {
    const { client, bodies } = stubClient();
    const transport = new FoundryTransport(
      { resource: 'r', deployments: { 'claude-haiku-4-5': 'haiku-dev' } },
      client,
    );

    await transport.send(request);
    expect(bodies[0]?.['model']).toBe('haiku-dev');
  });

  it('usa el id del modelo si no hay despliegue configurado', async () => {
    const { client, bodies } = stubClient();
    await new FoundryTransport({ resource: 'r', deployments: {} }, client).send(request);
    expect(bodies[0]?.['model']).toBe('claude-haiku-4-5');
  });

  it('arma el mismo cuerpo que AnthropicTransport salvo el modelo', async () => {
    const anthropic = stubClient();
    const foundry = stubClient();
    await new AnthropicTransport(anthropic.client).send(request);
    await new FoundryTransport(
      { resource: 'r', deployments: { 'claude-haiku-4-5': 'haiku-dev' } },
      foundry.client,
    ).send(request);

    // Se compara lo que viaja por la red, sin el modelo: el formato de salida
    // trae funciones nuevas en cada llamada y no son iguales por identidad.
    const enLaRed = (cuerpo: Record<string, unknown>) =>
      JSON.parse(JSON.stringify({ ...cuerpo, model: undefined })) as unknown;
    const cuerpoFoundry = foundry.bodies[0]!;
    expect(enLaRed(cuerpoFoundry)).toEqual(enLaRed(anthropic.bodies[0]!));
    // El punto de caché queda solo en el bloque cacheable.
    expect(cuerpoFoundry['system']).toEqual([
      { type: 'text', text: 'instrucciones estables', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'nota sin caché' },
    ]);
  });

  it('traduce el uso de tokens, incluida la lectura de caché', async () => {
    const { client } = stubClient();
    const response = await new FoundryTransport({ resource: 'r', deployments: {} }, client).send(
      request,
    );
    expect(response.parsedOutput).toEqual({ ok: true });
    expect(response.usage.cacheReadInputTokens).toBe(1_200);
  });
});

describe('createTransport', () => {
  it('usa la API de Anthropic por defecto', () => {
    expect(createTransport({})).toBeInstanceOf(AnthropicTransport);
    expect(createTransport({})).not.toBeInstanceOf(FoundryTransport);
  });

  it('usa Foundry con LLM_PROVIDER=foundry', () => {
    const transport = createTransport({
      LLM_PROVIDER: 'foundry',
      ANTHROPIC_FOUNDRY_RESOURCE: 'idealize-dev.services.ai.azure.com',
      ANTHROPIC_FOUNDRY_API_KEY: 'clave-de-prueba',
    });
    expect(transport).toBeInstanceOf(FoundryTransport);
  });

  it('usa Vertex AI con LLM_PROVIDER=vertex y exige el proyecto', () => {
    expect(() => createTransport({ LLM_PROVIDER: 'vertex' })).toThrow(
      /requiere GOOGLE_CLOUD_PROJECT/,
    );
    expect(
      createTransport({
        LLM_PROVIDER: 'vertex',
        GOOGLE_CLOUD_PROJECT: 'arca-de-samuel',
      }),
    ).toBeInstanceOf(VertexTransport);
  });

  it('falla al arrancar ante un proveedor desconocido', () => {
    expect(() => createTransport({ LLM_PROVIDER: 'openai' })).toThrow(/no es un proveedor válido/);
  });
});
