import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import type { EffortLevel, ModelId, TokenUsage } from '@idealize/schemas';
import type { SystemBlock } from './transport.js';

/** Una petición dentro de un lote, identificada para poder casar su respuesta. */
export interface BatchItem<TSchema extends z.ZodType = z.ZodType> {
  /** Id propio, único dentro del lote. Vuelve tal cual en el resultado. */
  customId: string;
  model: ModelId;
  maxTokens: number;
  effort: EffortLevel;
  system: SystemBlock[];
  userContent: string;
  outputSchema: TSchema;
}

/** Resultado de una petición del lote: la salida parseada, o el error que la hundió. */
export interface BatchItemResult {
  customId: string;
  parsedOutput: unknown;
  usage: TokenUsage;
  stopReason: string | null;
  error: string | null;
}

export interface BatchStatus {
  batchId: string;
  /** `ended` significa que ya se puede pedir el resultado de todo el lote. */
  processingStatus: 'in_progress' | 'canceling' | 'ended';
  succeeded: number;
  errored: number;
  canceled: number;
  expired: number;
}

/**
 * Puerto de la Batch API.
 *
 * Existe por lo mismo que `LlmTransport`: el runner de regresión tiene que
 * poder probarse sin llave y sin esperar a que un lote real termine.
 */
export interface BatchTransport {
  submit(items: readonly BatchItem[]): Promise<string>;
  status(batchId: string): Promise<BatchStatus>;
  results(batchId: string): Promise<BatchItemResult[]>;
}

/** Un lote que terminó con peticiones fallidas: quién falló y por qué. */
export class BatchItemsFailedError extends Error {
  constructor(
    readonly batchId: string,
    readonly failures: readonly BatchItemResult[],
  ) {
    super(
      `El lote ${batchId} terminó con ${failures.length} petición(es) fallida(s): ` +
        failures.map((failure) => `${failure.customId} (${failure.error})`).join(', '),
    );
    this.name = 'BatchItemsFailedError';
  }
}

export class BatchTimeoutError extends Error {
  constructor(
    readonly batchId: string,
    readonly waitedMs: number,
  ) {
    super(`El lote ${batchId} no terminó tras ${Math.round(waitedMs / 1000)} s de espera.`);
    this.name = 'BatchTimeoutError';
  }
}

export interface RunBatchOptions {
  /** Cada cuánto se pregunta por el estado del lote. */
  pollIntervalMs?: number;
  /** Tope de espera. La Batch API promete 24 h, pero un runner no espera tanto. */
  timeoutMs?: number;
  onProgress?: (status: BatchStatus) => void;
  /** Inyectable para que los tests no duerman de verdad. */
  sleep?: (ms: number) => Promise<void>;
}

const dormir = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Envía el lote, espera a que termine y devuelve los resultados indexados por
 * `customId`. Un lote con peticiones fallidas es un error del runner: si A2 no
 * respondió para uno de los casos, no hay nada que comparar contra su snapshot.
 */
export async function runBatch(
  transport: BatchTransport,
  items: readonly BatchItem[],
  options: RunBatchOptions = {},
): Promise<Map<string, BatchItemResult>> {
  const {
    pollIntervalMs = 15_000,
    timeoutMs = 60 * 60_000,
    onProgress,
    sleep = dormir,
  } = options;

  const batchId = await transport.submit(items);
  const empezoEn = Date.now();

  for (;;) {
    const status = await transport.status(batchId);
    onProgress?.(status);
    if (status.processingStatus === 'ended') break;

    const esperado = Date.now() - empezoEn;
    if (esperado >= timeoutMs) throw new BatchTimeoutError(batchId, esperado);
    await sleep(pollIntervalMs);
  }

  const results = await transport.results(batchId);
  const fallidas = results.filter((result) => result.error !== null);
  if (fallidas.length > 0) throw new BatchItemsFailedError(batchId, fallidas);

  return new Map(results.map((result) => [result.customId, result]));
}

/** Implementación real contra `client.messages.batches`. */
export class AnthropicBatchTransport implements BatchTransport {
  private readonly client: Anthropic;

  constructor(client?: Anthropic) {
    this.client = client ?? new Anthropic();
  }

  async submit(items: readonly BatchItem[]): Promise<string> {
    const batch = await this.client.messages.batches.create({
      requests: items.map((item) => ({
        custom_id: item.customId,
        params: {
          model: item.model,
          max_tokens: item.maxTokens,
          thinking: { type: 'adaptive' as const },
          output_config: {
            effort: item.effort,
            format: zodOutputFormat(item.outputSchema),
          },
          system: item.system.map((block) => ({
            type: 'text' as const,
            text: block.text,
            ...(block.cacheable ? { cache_control: { type: 'ephemeral' as const } } : {}),
          })),
          messages: [{ role: 'user' as const, content: item.userContent }],
        },
      })),
    });

    return batch.id;
  }

  async status(batchId: string): Promise<BatchStatus> {
    const batch = await this.client.messages.batches.retrieve(batchId);
    return {
      batchId: batch.id,
      processingStatus: batch.processing_status,
      succeeded: batch.request_counts.succeeded,
      errored: batch.request_counts.errored,
      canceled: batch.request_counts.canceled,
      expired: batch.request_counts.expired,
    };
  }

  async results(batchId: string): Promise<BatchItemResult[]> {
    const salidas: BatchItemResult[] = [];

    for await (const entry of await this.client.messages.batches.results(batchId)) {
      if (entry.result.type !== 'succeeded') {
        salidas.push({
          customId: entry.custom_id,
          parsedOutput: null,
          usage: sinUso(),
          stopReason: null,
          error: entry.result.type,
        });
        continue;
      }

      const message = entry.result.message;
      salidas.push({
        customId: entry.custom_id,
        // El lote no pasa por `messages.parse`, así que el bloque estructurado
        // se extrae a mano y lo valida el runner contra el schema del contrato.
        parsedOutput: extraerSalida(message),
        usage: {
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
          cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
        },
        stopReason: message.stop_reason,
        error: null,
      });
    }

    return salidas;
  }
}

function sinUso(): TokenUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
  };
}

/** Primer bloque de texto del mensaje, parseado como JSON. */
function extraerSalida(message: { content: unknown[] }): unknown {
  for (const bloque of message.content) {
    if (typeof bloque !== 'object' || bloque === null) continue;
    const texto = (bloque as { type?: string; text?: string });
    if (texto.type !== 'text' || texto.text === undefined) continue;
    try {
      return JSON.parse(texto.text);
    } catch {
      return null;
    }
  }
  return null;
}
