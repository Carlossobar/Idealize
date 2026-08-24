import type { z } from 'zod';
import type { TokenUsage } from '@idealize/schemas';
import type { LlmRequest, LlmResponse, LlmTransport } from '../src/index.js';

export interface FakeReply {
  output: unknown;
  usage?: Partial<TokenUsage>;
  stopReason?: string | null;
  refusalCategory?: string | null;
}

/**
 * Doble del transporte. Devuelve respuestas encoladas y guarda las peticiones
 * recibidas, para poder afirmar qué modelo se usó y dónde quedó el punto de
 * caché sin llamar a la API.
 */
export class FakeTransport implements LlmTransport {
  readonly requests: LlmRequest<z.ZodType>[] = [];
  private readonly replies: FakeReply[] = [];

  enqueue(reply: FakeReply): this {
    this.replies.push(reply);
    return this;
  }

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    this.requests.push(request as LlmRequest<z.ZodType>);
    const reply = this.replies.shift();
    if (!reply) throw new Error('FakeTransport: no quedan respuestas encoladas');

    return {
      parsedOutput: reply.output as z.infer<TSchema>,
      usage: {
        inputTokens: 1_000,
        outputTokens: 500,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
        ...reply.usage,
      },
      stopReason: reply.stopReason ?? 'end_turn',
      refusalCategory: reply.refusalCategory ?? null,
      model: request.model,
    };
  }
}
