import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import type { AgentId, EffortLevel, ModelId, TokenUsage } from '@idealize/schemas';

/** Bloque del system prompt. `cacheable` marca dónde va el punto de caché. */
export interface SystemBlock {
  text: string;
  cacheable: boolean;
}

export interface LlmRequest<TSchema extends z.ZodType> {
  /**
   * Agente que hace la llamada. Los transportes de modelos lo ignoran; el de
   * agentes de Foundry lo usa para saber a qué agente invocar (ADR 0004).
   */
  agentId: AgentId;
  model: ModelId;
  maxTokens: number;
  effort: EffortLevel;
  /** Prefijo estable: instrucciones del agente, catálogos, formato de salida. */
  system: SystemBlock[];
  /** Contenido volátil: los datos del proyecto de esta corrida. */
  userContent: string;
  outputSchema: TSchema;
}

export interface LlmResponse<TValue> {
  parsedOutput: TValue | null;
  usage: TokenUsage;
  stopReason: string | null;
  refusalCategory: string | null;
  model: string;
}

/**
 * Puerto mínimo del SDK. Existe para que los tests unitarios del grafo y de los
 * agentes corran sin llave de API y sin gastar presupuesto: T1 inyecta un doble
 * y solo el runner de evaluación (T4) habla con la API de verdad.
 */
export interface LlmTransport {
  send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>>;
}

/**
 * Lo único que el transporte usa del SDK. Lo cumplen tanto `Anthropic` como
 * `AnthropicFoundry`, y un doble de prueba no necesita más que esto.
 */
export interface MessagesStreamClient {
  messages: Pick<Anthropic['messages'], 'stream'>;
}

/**
 * El SDK valida la salida con Zod dentro de `messages.parse` y, si no cumple,
 * lanza un error sin la salida. Acá solo se lee el JSON: valida el router, que
 * así trata igual a todos los proveedores, registra el error y le pasa la
 * salida al grafo para que reintente con feedback.
 */
function parseJsonOrNull(content: string): unknown {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return null;
  }
}

/** Transporte real contra la API de Anthropic. */
export class AnthropicTransport implements LlmTransport {
  private readonly client: MessagesStreamClient;

  /**
   * @param modelName Traduce el id de modelo al nombre que espera el
   *   proveedor. En la API de Anthropic es el mismo id; en Foundry es el
   *   nombre del despliegue.
   */
  constructor(
    client?: MessagesStreamClient,
    private readonly modelName: (model: ModelId) => string = (model) => model,
  ) {
    // Sin argumentos, el SDK resuelve la credencial del entorno
    // (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN o el perfil de `ant auth login`).
    this.client = client ?? new Anthropic();
  }

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    /*
     * El orden de renderizado del prompt es tools → system → messages, así que
     * todo lo estable va en `system` con el punto de caché al final del último
     * bloque cacheable, y los datos que cambian en cada corrida van en
     * `messages`. Si el prefijo baja de ~1024 tokens la caché no se activa y no
     * hay error: se detecta mirando `cache_read_input_tokens` en el libro.
     */
    const system = request.system.map((block) => ({
      type: 'text' as const,
      text: block.text,
      ...(block.cacheable ? { cache_control: { type: 'ephemeral' as const } } : {}),
    }));

    // Por streaming: sin él, el SDK rechaza topes de salida sobre ~21.000
    // tokens, y A1 llegó a necesitar más al reintentar con las respuestas a
    // sus bloqueantes (ID-203). La respuesta final es la misma que con `parse`.
    const stream = this.client.messages.stream({
      model: this.modelName(request.model),
      max_tokens: request.maxTokens,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: request.effort,
        format: { ...zodOutputFormat(request.outputSchema), parse: parseJsonOrNull },
      },
      system,
      messages: [{ role: 'user', content: request.userContent }],
    });
    const response = await stream.finalMessage();

    return {
      parsedOutput: (response.parsed_output ?? null) as z.infer<TSchema> | null,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheCreationInputTokens: response.usage.cache_creation_input_tokens ?? 0,
        cacheReadInputTokens: response.usage.cache_read_input_tokens ?? 0,
      },
      stopReason: response.stop_reason,
      refusalCategory: response.stop_details?.category ?? null,
      model: response.model,
    };
  }
}
