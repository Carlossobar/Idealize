import type { ModelId, TokenUsage } from '@idealize/schemas';

/**
 * Precios en USD por millón de tokens.
 * Claude en Microsoft Foundry se factura a las tarifas de primera parte de
 * Anthropic (vía Microsoft Marketplace). Gemini 3.8 Flash usa las tarifas
 * no globales de Vertex AI para la multi-región `us`.
 *
 * Escribir en caché cuesta ~1.25x el input y leerla ~0.1x; esos multiplicadores
 * son los que hacen que el prompt caching valga la pena para el prefijo estable.
 */
export const CACHE_WRITE_MULTIPLIER = 1.25;
export const CACHE_READ_MULTIPLIER = 0.1;

/**
 * La Batch API cobra la mitad, a cambio de que la respuesta llegue cuando
 * llegue. Es lo que hace viable correr el golden set completo en cada cambio
 * de prompt sin vaciar el presupuesto del curso.
 */
export const BATCH_DISCOUNT = 0.5;

export interface ModelPricing {
  /** USD por millón de tokens de entrada. */
  readonly inputPerMTok: number;
  /** USD por millón de tokens de salida. */
  readonly outputPerMTok: number;
  /** Ventana de contexto, en tokens. */
  readonly contextWindow: number;
  /**
   * Precio promocional vigente hasta la fecha indicada (exclusiva).
   * Sonnet 5 tiene tarifa de lanzamiento hasta el 31 de agosto de 2026.
   */
  readonly introductory?: {
    readonly inputPerMTok: number;
    readonly outputPerMTok: number;
    readonly until: string;
  };
}

export const MODEL_PRICING: Record<ModelId, ModelPricing> = {
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20, contextWindow: 1_000_000 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10, contextWindow: 1_000_000 },
  // Tarifa para prompts de hasta 100.000 tokens; sobre eso sube a 0,50 / 2,50.
  // V1 recibe un resumen del proyecto de unos 20.000 tokens, lejos del umbral.
  'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5, contextWindow: 1_000_000 },
  'claude-opus-5': { inputPerMTok: 5, outputPerMTok: 25, contextWindow: 1_000_000 },
  'claude-sonnet-5': {
    inputPerMTok: 3,
    outputPerMTok: 15,
    contextWindow: 1_000_000,
    introductory: { inputPerMTok: 2, outputPerMTok: 10, until: '2026-09-01T00:00:00.000Z' },
  },
  'claude-haiku-4-5': { inputPerMTok: 1, outputPerMTok: 5, contextWindow: 200_000 },
  'claude-opus-4-8': { inputPerMTok: 5, outputPerMTok: 25, contextWindow: 1_000_000 },
  'claude-sonnet-4-6': { inputPerMTok: 3, outputPerMTok: 15, contextWindow: 1_000_000 },
  'gemini-3.8-flash': {
    inputPerMTok: 1.65,
    outputPerMTok: 8.25,
    contextWindow: 1_000_000,
    // Precio introductorio de Vertex AI vigente hasta el 1 de enero de 2027.
    introductory: {
      inputPerMTok: 0.825,
      outputPerMTok: 4.125,
      until: '2027-01-01T00:00:00.000Z',
    },
  },
};

/** Tarifa vigente para un modelo en una fecha dada, aplicando el precio promocional si corresponde. */
export function effectiveRates(model: ModelId, at: Date = new Date()) {
  const pricing = MODEL_PRICING[model];
  const promo = pricing.introductory;
  if (promo && at < new Date(promo.until)) {
    return { inputPerMTok: promo.inputPerMTok, outputPerMTok: promo.outputPerMTok };
  }
  return { inputPerMTok: pricing.inputPerMTok, outputPerMTok: pricing.outputPerMTok };
}

/**
 * Costo en USD de una llamada. Los cuatro contadores de token se cobran a
 * tarifas distintas, así que sumarlos antes de multiplicar da un número mal.
 */
export function computeCostUsd(model: ModelId, usage: TokenUsage, at: Date = new Date()): number {
  const { inputPerMTok, outputPerMTok } = effectiveRates(model, at);
  const perToken = inputPerMTok / 1_000_000;

  const inputCost = usage.inputTokens * perToken;
  const cacheWriteCost = usage.cacheCreationInputTokens * perToken * CACHE_WRITE_MULTIPLIER;
  const cacheReadCost = usage.cacheReadInputTokens * perToken * CACHE_READ_MULTIPLIER;
  const outputCost = usage.outputTokens * (outputPerMTok / 1_000_000);

  return inputCost + cacheWriteCost + cacheReadCost + outputCost;
}

/** Costo de una llamada enviada por lote, con el descuento ya aplicado. */
export function computeBatchCostUsd(
  model: ModelId,
  usage: TokenUsage,
  at: Date = new Date(),
): number {
  return computeCostUsd(model, usage, at) * BATCH_DISCOUNT;
}

/** Total de tokens de una llamada, para contrastar contra el tope de la corrida. */
export function totalTokens(usage: TokenUsage): number {
  return (
    usage.inputTokens +
    usage.outputTokens +
    usage.cacheCreationInputTokens +
    usage.cacheReadInputTokens
  );
}
