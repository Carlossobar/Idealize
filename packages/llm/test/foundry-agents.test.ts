import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  FoundryAgentTransport,
  FoundryProjectClient,
  FoundryRequestError,
  createTransport,
  loadFoundryAgentsConfig,
  promptAgentDefinition,
  publishFoundryAgent,
  type LlmRequest,
} from '../src/index.js';

const ENDPOINT = 'https://idialize-resource.services.ai.azure.com/api/projects/idialize';

interface Call {
  method: string;
  url: string;
  body: unknown;
  auth: string | null;
}

/**
 * `fetch` falso que responde en orden con lo encolado y guarda cada petición.
 * Lo que queda en `calls` es lo que viajaría a Foundry.
 */
function fakeFetch(replies: { status?: number; body: unknown }[]) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({
      method: init.method ?? 'GET',
      url,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.get('Authorization'),
    });
    const reply = replies.shift();
    if (!reply) throw new Error('fakeFetch: no quedan respuestas encoladas');
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  };
  const client = new FoundryProjectClient(ENDPOINT, async () => 'token-de-prueba', fetchFn);
  return { client, calls };
}

const config = loadFoundryAgentsConfig({ IDEALIZE_FOUNDRY_PROJECT_ENDPOINT: `${ENDPOINT}/` });
const noSleep = async () => {};

const request: LlmRequest<z.ZodType> = {
  agentId: 'A1_DISCOVERY',
  model: 'claude-sonnet-5-5',
  maxTokens: 16_000,
  effort: 'high',
  system: [{ text: 'instrucciones estables', cacheable: true }],
  userContent: 'datos de la corrida',
  outputSchema: z.object({ ok: z.boolean() }),
};

function respuesta(overrides: Record<string, unknown> = {}) {
  return {
    id: 'resp_1',
    status: 'completed',
    model: 'claude-sonnet-5-5',
    error: null,
    incomplete_details: null,
    output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }],
    usage: {
      input_tokens: 4_927,
      output_tokens: 300,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    },
    ...overrides,
  };
}

describe('loadFoundryAgentsConfig', () => {
  it('exige el endpoint del proyecto', () => {
    expect(() => loadFoundryAgentsConfig({})).toThrow(/IDEALIZE_FOUNDRY_PROJECT_ENDPOINT/);
  });

  it('quita la barra final del endpoint', () => {
    expect(config.projectEndpoint).toBe(ENDPOINT);
  });
});

describe('FoundryAgentTransport', () => {
  it('invoca al agente por nombre, en segundo plano, solo con los datos del proyecto', async () => {
    const { client, calls } = fakeFetch([{ body: respuesta() }]);
    await new FoundryAgentTransport(config, client, noSleep).send(request);

    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: `${ENDPOINT}/openai/v1/responses`,
      auth: 'Bearer token-de-prueba',
    });
    // Ni el prompt, ni el modelo, ni el esfuerzo: viven en el agente publicado.
    expect(calls[0]!.body).toEqual({
      agent_reference: { type: 'agent_reference', name: 'idealize-a1-discovery' },
      input: 'datos de la corrida',
      max_output_tokens: 16_000,
      background: true,
    });
  });

  it('consulta la respuesta hasta que termina', async () => {
    const { client, calls } = fakeFetch([
      { body: respuesta({ status: 'queued', output: [] }) },
      { body: respuesta({ status: 'in_progress', output: [] }) },
      { body: respuesta() },
    ]);
    const response = await new FoundryAgentTransport(config, client, noSleep).send(request);

    expect(calls.map((call) => `${call.method} ${call.url.replace(ENDPOINT, '')}`)).toEqual([
      'POST /openai/v1/responses',
      'GET /openai/v1/responses/resp_1',
      'GET /openai/v1/responses/resp_1',
    ]);
    expect(response.parsedOutput).toEqual({ ok: true });
    expect(response.stopReason).toBe('end_turn');
    expect(response.model).toBe('claude-sonnet-5-5');
  });

  it('separa del input lo leído y lo escrito en caché', async () => {
    const { client } = fakeFetch([
      {
        body: respuesta({
          usage: {
            input_tokens: 6_245,
            output_tokens: 300,
            input_tokens_details: { cached_tokens: 6_000, cache_write_tokens: 27 },
          },
        }),
      },
    ]);
    const { usage } = await new FoundryAgentTransport(config, client, noSleep).send(request);
    expect(usage).toEqual({
      inputTokens: 218,
      outputTokens: 300,
      cacheCreationInputTokens: 27,
      cacheReadInputTokens: 6_000,
    });
  });

  it('una salida cortada por tope de tokens no se parsea', async () => {
    const { client } = fakeFetch([
      {
        body: respuesta({
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
          output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":' }] }],
        }),
      },
    ]);
    const response = await new FoundryAgentTransport(config, client, noSleep).send(request);
    expect(response.stopReason).toBe('max_tokens');
    expect(response.parsedOutput).toBeNull();
  });

  it('reporta una negativa del modelo como refusal', async () => {
    const { client } = fakeFetch([
      {
        body: respuesta({
          output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No puedo.' }] }],
        }),
      },
    ]);
    const response = await new FoundryAgentTransport(config, client, noSleep).send(request);
    expect(response.stopReason).toBe('refusal');
    expect(response.parsedOutput).toBeNull();
  });

  it('falla con el detalle de Foundry ante un error HTTP', async () => {
    const { client } = fakeFetch([
      { status: 400, body: { error: { message: 'Not allowed when agent is specified.' } } },
    ]);
    const send = new FoundryAgentTransport(config, client, noSleep).send(request);
    await expect(send).rejects.toBeInstanceOf(FoundryRequestError);
    await expect(send).rejects.toThrow(/Not allowed when agent is specified/);
  });

  it('falla si la respuesta termina en failed', async () => {
    const { client } = fakeFetch([
      { body: respuesta({ status: 'failed', error: { message: 'cuota agotada' }, output: [] }) },
    ]);
    await expect(new FoundryAgentTransport(config, client, noSleep).send(request)).rejects.toThrow(
      /failed: cuota agotada/,
    );
  });

  it('se niega a llamar a un agente que no se publica', async () => {
    const { client } = fakeFetch([]);
    await expect(
      new FoundryAgentTransport(config, client, noSleep).send({
        ...request,
        agentId: 'T4_AGENTEVAL',
      }),
    ).rejects.toThrow(/no tiene agente publicado/);
  });
});

describe('publishFoundryAgent', () => {
  const definition = promptAgentDefinition({
    deployment: 'claude-sonnet-5-5',
    instructions: 'instrucciones estables',
    effort: 'high',
    outputName: 'A1_DISCOVERY',
    outputSchema: z.object({ ok: z.boolean() }),
  });
  const agent = { name: 'idealize-a1-discovery', description: 'A1', definition };

  it('pone el JSON Schema de salida en la definición del agente', () => {
    expect(definition.text.format).toMatchObject({
      type: 'json_schema',
      name: 'A1_DISCOVERY',
      strict: true,
      schema: { type: 'object', additionalProperties: false, required: ['ok'] },
    });
    expect(definition.reasoning).toEqual({ effort: 'high' });
  });

  it('crea el agente si no existe', async () => {
    const { client, calls } = fakeFetch([
      { status: 404, body: { error: { message: 'not found' } } },
      { body: { name: agent.name, versions: { latest: { version: '1', definition } } } },
    ]);
    const result = await publishFoundryAgent(client, agent);

    expect(result).toEqual({ name: agent.name, version: '1', action: 'created' });
    expect(calls[1]).toMatchObject({ method: 'POST', body: agent });
    expect(calls[1]!.url).toBe(`${ENDPOINT}/agents?api-version=v1`);
  });

  it('agrega una versión si la definición cambió', async () => {
    const anterior = { ...definition, instructions: 'prompt viejo' };
    const { client, calls } = fakeFetch([
      { body: { name: agent.name, versions: { latest: { version: '3', definition: anterior } } } },
      { body: { version: '4' } },
    ]);
    const result = await publishFoundryAgent(client, agent);

    expect(result).toEqual({ name: agent.name, version: '4', action: 'updated' });
    expect(calls[1]!.url).toBe(`${ENDPOINT}/agents/idealize-a1-discovery/versions?api-version=v1`);
    expect(calls[1]!.body).toEqual({ description: 'A1', definition });
  });

  it('no crea versión si la definición es igual, aunque cambie el orden de las claves', async () => {
    const { kind, model, instructions, reasoning, text } = definition;
    const igual = { text, reasoning, instructions, model, kind };
    const { client, calls } = fakeFetch([
      { body: { name: agent.name, versions: { latest: { version: '4', definition: igual } } } },
    ]);
    const result = await publishFoundryAgent(client, agent);

    expect(result).toEqual({ name: agent.name, version: '4', action: 'unchanged' });
    expect(calls).toHaveLength(1);
  });
});

describe('createTransport', () => {
  it('usa los agentes de Foundry con LLM_PROVIDER=foundry-agents', () => {
    const transport = createTransport({
      LLM_PROVIDER: 'foundry-agents',
      IDEALIZE_FOUNDRY_PROJECT_ENDPOINT: ENDPOINT,
    });
    expect(transport).toBeInstanceOf(FoundryAgentTransport);
  });
});
