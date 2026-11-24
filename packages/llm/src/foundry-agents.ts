import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { DefaultAzureCredential, getBearerTokenProvider } from '@azure/identity';
import { z } from 'zod';
import type { AgentId, EffortLevel, TokenUsage } from '@idealize/schemas';
import { FOUNDRY_TOKEN_SCOPE } from './foundry.js';
import type { LlmRequest, LlmResponse, LlmTransport } from './transport.js';

/**
 * Nombre estable de cada agente de Idealize en Foundry Agent Service
 * (ADR 0004). T1, T2 y T4 no corren en la app y no se publican.
 */
export const FOUNDRY_AGENT_NAMES: Partial<Record<AgentId, string>> = {
  A1_DISCOVERY: 'idealize-a1-discovery',
  A2_DATAMODEL: 'idealize-a2-datamodel',
  A3_APIDESIGNER: 'idealize-a3-apidesigner',
  A4_UXDESIGNER: 'idealize-a4-uxdesigner',
  A5_ARCHITECT: 'idealize-a5-architect',
  A6_DOCWRITER: 'idealize-a6-docwriter',
  A7_UNITTESTS: 'idealize-a7-unittests',
  V1_CONSISTENCY: 'idealize-v1-consistency',
  V2_BLOCKING: 'idealize-v2-blocking',
};

export function foundryAgentName(agentId: AgentId): string {
  const name = FOUNDRY_AGENT_NAMES[agentId];
  if (!name) throw new Error(`${agentId} no tiene agente publicado en Foundry.`);
  return name;
}

export const FoundryAgentsConfig = z.object({
  /** Endpoint del proyecto, p. ej. `https://idialize-resource.services.ai.azure.com/api/projects/idialize`. */
  projectEndpoint: z.url(),
  /** Cada cuánto se consulta una respuesta en segundo plano. */
  pollIntervalMs: z.number().int().min(100).default(2_000),
  /** Tope de espera de una llamada. A6 con Opus puede pasar varios minutos. */
  timeoutMs: z
    .number()
    .int()
    .min(1_000)
    .default(15 * 60_000),
});

export type FoundryAgentsConfig = z.infer<typeof FoundryAgentsConfig>;

export function loadFoundryAgentsConfig(
  env: Record<string, string | undefined> = process.env,
): FoundryAgentsConfig {
  const projectEndpoint = env['IDEALIZE_FOUNDRY_PROJECT_ENDPOINT'];
  if (!projectEndpoint) {
    throw new Error('LLM_PROVIDER=foundry-agents requiere IDEALIZE_FOUNDRY_PROJECT_ENDPOINT');
  }
  return FoundryAgentsConfig.parse({ projectEndpoint: projectEndpoint.replace(/\/+$/, '') });
}

/** Error HTTP del plano de datos del proyecto de Foundry. */
export class FoundryRequestError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly detail: string,
  ) {
    super(`Foundry respondió ${status} en ${path}: ${detail}`);
    this.name = 'FoundryRequestError';
  }
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Cliente mínimo del plano de datos del proyecto. Lo comparten el transporte y
 * el script de publicación; los tests le inyectan un `fetch` y un token falsos.
 */
export class FoundryProjectClient {
  private readonly getToken: () => Promise<string>;

  constructor(
    private readonly endpoint: string,
    getToken?: () => Promise<string>,
    private readonly fetchFn: FetchFn = fetch,
  ) {
    // En Container Apps resuelve la identidad administrada; en local, `az login`.
    this.getToken =
      getToken ?? getBearerTokenProvider(new DefaultAzureCredential(), FOUNDRY_TOKEN_SCOPE);
  }

  /** Devuelve el cuerpo JSON, o `null` si es 404 y `allowNotFound` está activo. */
  async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    options: { allowNotFound?: boolean } = {},
  ): Promise<T | null> {
    const response = await this.fetchFn(`${this.endpoint}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.getToken()}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    if (response.status === 404 && options.allowNotFound) return null;
    if (!response.ok) {
      const text = await response.text();
      let detail = text;
      try {
        detail = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text;
      } catch {
        // El cuerpo no es JSON; se usa tal cual.
      }
      throw new FoundryRequestError(response.status, path, detail.slice(0, 500));
    }
    return (await response.json()) as T;
  }
}

/** Definición de un agente _prompt_, tal como la guarda Foundry. */
export interface PromptAgentDefinition {
  kind: 'prompt';
  model: string;
  instructions: string;
  reasoning: { effort: EffortLevel };
  text: {
    format: {
      type: 'json_schema';
      name: string;
      strict: true;
      schema: Record<string, unknown>;
    };
  };
}

/**
 * Arma la definición de un agente. El formato de salida va en la definición y
 * no en cada llamada, y el JSON Schema sale del mismo `zodOutputFormat` que usa
 * `AnthropicTransport`, así los dos caminos piden exactamente la misma salida.
 *
 * El esfuerzo también queda fijo acá: la Responses API rechaza `reasoning`
 * en una llamada con `agent_reference`.
 */
export function promptAgentDefinition(params: {
  deployment: string;
  instructions: string;
  effort: EffortLevel;
  outputName: string;
  outputSchema: z.ZodType;
}): PromptAgentDefinition {
  const format = zodOutputFormat(params.outputSchema as never);
  return {
    kind: 'prompt',
    model: params.deployment,
    instructions: params.instructions,
    reasoning: { effort: params.effort },
    text: {
      format: {
        type: 'json_schema',
        name: params.outputName,
        strict: true,
        schema: format.schema as Record<string, unknown>,
      },
    },
  };
}

interface AgentObject {
  name: string;
  versions: { latest: { version: string; definition: unknown } };
}

interface AgentVersionObject {
  version: string;
}

export type PublishAction = 'created' | 'updated' | 'unchanged';

/** JSON con las claves ordenadas, para comparar definiciones sin depender del orden. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/**
 * Publica un agente: lo crea si no existe y agrega una versión si la
 * definición cambió. Si es igual a la última versión no hace nada, para que
 * correr el script en cada despliegue no llene el agente de versiones vacías.
 *
 * `POST /agents` responde 409 si el agente ya existe; las versiones nuevas van
 * a `POST /agents/{nombre}/versions` (spike de ID-203).
 */
export async function publishFoundryAgent(
  client: FoundryProjectClient,
  agent: { name: string; description: string; definition: PromptAgentDefinition },
): Promise<{ name: string; version: string; action: PublishAction }> {
  const path = `/agents/${agent.name}`;
  const existing = await client.request<AgentObject>('GET', `${path}?api-version=v1`, undefined, {
    allowNotFound: true,
  });

  if (existing === null) {
    const created = await client.request<AgentObject>('POST', '/agents?api-version=v1', agent);
    return { name: agent.name, version: created!.versions.latest.version, action: 'created' };
  }

  const latest = existing.versions.latest;
  if (canonical(latest.definition) === canonical(agent.definition)) {
    return { name: agent.name, version: latest.version, action: 'unchanged' };
  }

  const version = await client.request<AgentVersionObject>(
    'POST',
    `${path}/versions?api-version=v1`,
    { description: agent.description, definition: agent.definition },
  );
  return { name: agent.name, version: version!.version, action: 'updated' };
}

/** Lo que el transporte lee de un objeto `response` de la Responses API. */
interface ResponsesApiResponse {
  id: string;
  status: 'queued' | 'in_progress' | 'completed' | 'incomplete' | 'failed' | 'cancelled';
  model: string;
  error: { message?: string } | null;
  incomplete_details: { reason?: string } | null;
  output?: {
    type: string;
    content?: { type: string; text?: string; refusal?: string }[];
  }[];
  usage?: {
    input_tokens: number;
    output_tokens: number;
    input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  };
}

const PENDIENTE = new Set(['queued', 'in_progress']);

/**
 * Llama a los agentes de Idealize publicados en Foundry Agent Service
 * (ADR 0004). El motor no cambia: el router le pasa el mismo `LlmRequest` y
 * este transporte invoca al agente por nombre con los datos del proyecto.
 *
 * **No es el camino de producción.** Con Claude, la Responses API toma el
 * JSON Schema del agente como sugerencia: el modelo puede omitir campos
 * obligatorios, y en la corrida de punta a punta A3 lo hizo dos veces
 * seguidas. Producción usa `FoundryTransport`; los agentes publicados quedan
 * como registro versionado de modelo, prompt y schema (plan C del ADR 0004).
 *
 * Diferencias con los transportes de modelos, todas medidas en el spike:
 * - Las instrucciones (el prefijo estable), el modelo, el esfuerzo y el
 *   formato de salida viven en el agente publicado, así que `system`,
 *   `model` y `effort` de la petición no viajan. El script de publicación es
 *   el que los mantiene iguales al código.
 * - No hay punto de caché: por esta vía Foundry no aplica el caché de prompt.
 * - La llamada va en segundo plano (`background: true`) y se consulta hasta
 *   que termina, porque una etapa larga supera los 300 s que undici espera
 *   sin recibir bytes, con o sin streaming.
 */
export class FoundryAgentTransport implements LlmTransport {
  private readonly client: FoundryProjectClient;

  constructor(
    private readonly config: FoundryAgentsConfig,
    client?: FoundryProjectClient,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    this.client = client ?? new FoundryProjectClient(config.projectEndpoint);
  }

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    const name = foundryAgentName(request.agentId);
    let response = await this.client.request<ResponsesApiResponse>('POST', '/openai/v1/responses', {
      agent_reference: { type: 'agent_reference', name },
      input: request.userContent,
      max_output_tokens: request.maxTokens,
      background: true,
    });

    const deadline = Date.now() + this.config.timeoutMs;
    while (PENDIENTE.has(response!.status)) {
      if (Date.now() > deadline) {
        throw new Error(
          `El agente ${name} no terminó en ${this.config.timeoutMs / 1000} s (respuesta ${response!.id}).`,
        );
      }
      await this.sleep(this.config.pollIntervalMs);
      response = await this.client.request<ResponsesApiResponse>(
        'GET',
        `/openai/v1/responses/${response!.id}`,
      );
    }

    return toLlmResponse(name, response!);
  }
}

function toLlmResponse<TValue>(name: string, response: ResponsesApiResponse): LlmResponse<TValue> {
  if (response.status === 'failed' || response.status === 'cancelled') {
    throw new Error(
      `El agente ${name} terminó en estado ${response.status}: ${response.error?.message ?? 'sin detalle'}.`,
    );
  }

  const content = (response.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? []);
  const refusal = content.find((part) => part.type === 'refusal');
  const text = content
    .filter((part) => part.type === 'output_text')
    .map((part) => part.text ?? '')
    .join('');

  let stopReason: string = response.status === 'completed' ? 'end_turn' : response.status;
  if (response.incomplete_details?.reason === 'max_output_tokens') stopReason = 'max_tokens';
  if (refusal) stopReason = 'refusal';

  // Una salida cortada o que no es JSON llega como null y el router la
  // reporta como AgentOutputParseError, igual que con los otros transportes.
  let parsedOutput: TValue | null = null;
  if (stopReason === 'end_turn') {
    try {
      parsedOutput = JSON.parse(text) as TValue;
    } catch {
      parsedOutput = null;
    }
  }

  return {
    parsedOutput,
    usage: toTokenUsage(response.usage),
    stopReason,
    // La Responses API da el texto de la negativa, no una categoría.
    refusalCategory: null,
    model: response.model,
  };
}

/**
 * En la Responses API `input_tokens` incluye lo leído y lo escrito en caché;
 * en el libro de costos cada contador va aparte porque se cobra distinto.
 */
function toTokenUsage(usage: ResponsesApiResponse['usage']): TokenUsage {
  const cacheRead = usage?.input_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = usage?.input_tokens_details?.cache_write_tokens ?? 0;
  return {
    inputTokens: Math.max(0, (usage?.input_tokens ?? 0) - cacheRead - cacheWrite),
    outputTokens: usage?.output_tokens ?? 0,
    cacheCreationInputTokens: cacheWrite,
    cacheReadInputTokens: cacheRead,
  };
}
