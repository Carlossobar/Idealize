import { describe, expect, it } from 'vitest';
import {
  CACHE_READ_MULTIPLIER,
  CACHE_WRITE_MULTIPLIER,
  MODEL_PRICING,
  computeCostUsd,
  effectiveRates,
  totalTokens,
} from '../src/index.js';
import { ModelId } from '@idealize/schemas';

const zero = {
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
};

describe('catálogo de precios', () => {
  it('cubre todos los modelos que ModelId permite rutear', () => {
    expect(Object.keys(MODEL_PRICING).sort()).toEqual([...ModelId.options].sort());
  });

  it('Opus cuesta más que Sonnet, y Sonnet más que Haiku', () => {
    expect(MODEL_PRICING['claude-opus-5'].inputPerMTok).toBeGreaterThan(
      MODEL_PRICING['claude-sonnet-5'].inputPerMTok,
    );
    expect(MODEL_PRICING['claude-sonnet-5'].inputPerMTok).toBeGreaterThan(
      MODEL_PRICING['claude-haiku-4-5'].inputPerMTok,
    );
  });
});

describe('effectiveRates', () => {
  it('aplica la tarifa de lanzamiento de Sonnet 5 mientras esté vigente', () => {
    const rates = effectiveRates('claude-sonnet-5', new Date('2026-08-23T00:00:00Z'));
    expect(rates).toEqual({ inputPerMTok: 2, outputPerMTok: 10 });
  });

  it('vuelve a la tarifa normal una vez vencida', () => {
    const rates = effectiveRates('claude-sonnet-5', new Date('2026-09-01T00:00:00Z'));
    expect(rates).toEqual({ inputPerMTok: 3, outputPerMTok: 15 });
  });

  it('aplica el precio de lanzamiento de Gemini 3.8 Flash en us-central1', () => {
    expect(effectiveRates('gemini-3.8-flash', new Date('2026-11-17T00:00:00Z'))).toEqual({
      inputPerMTok: 0.825,
      outputPerMTok: 4.125,
    });
    expect(effectiveRates('gemini-3.8-flash', new Date('2027-01-01T00:00:00Z'))).toEqual({
      inputPerMTok: 1.65,
      outputPerMTok: 8.25,
    });
  });

  it('los modelos sin promoción devuelven siempre su tarifa de lista', () => {
    expect(effectiveRates('claude-opus-5', new Date('2020-01-01T00:00:00Z'))).toEqual({
      inputPerMTok: 5,
      outputPerMTok: 25,
    });
  });
});

describe('computeCostUsd', () => {
  const at = new Date('2026-09-15T00:00:00Z'); // después de la promoción

  it('cobra input y output a tarifas distintas', () => {
    const cost = computeCostUsd(
      'claude-opus-5',
      { ...zero, inputTokens: 1_000_000, outputTokens: 1_000_000 },
      at,
    );
    expect(cost).toBeCloseTo(30, 6); // 5 de entrada + 25 de salida
  });

  it('cobra la escritura de caché a 1.25x el input', () => {
    const cost = computeCostUsd(
      'claude-opus-5',
      { ...zero, cacheCreationInputTokens: 1_000_000 },
      at,
    );
    expect(cost).toBeCloseTo(5 * CACHE_WRITE_MULTIPLIER, 6);
  });

  it('cobra la lectura de caché a 0.1x el input', () => {
    const cost = computeCostUsd('claude-opus-5', { ...zero, cacheReadInputTokens: 1_000_000 }, at);
    expect(cost).toBeCloseTo(5 * CACHE_READ_MULTIPLIER, 6);
  });

  it('leer de caché es mucho más barato que mandar el mismo prefijo sin cachear', () => {
    const sinCache = computeCostUsd('claude-sonnet-5', { ...zero, inputTokens: 500_000 }, at);
    const conCache = computeCostUsd(
      'claude-sonnet-5',
      { ...zero, cacheReadInputTokens: 500_000 },
      at,
    );
    expect(conCache).toBeLessThan(sinCache / 5);
  });

  it('una llamada sin tokens no cuesta nada', () => {
    expect(computeCostUsd('claude-haiku-4-5', zero, at)).toBe(0);
  });
});

describe('totalTokens', () => {
  it('suma los cuatro contadores', () => {
    expect(
      totalTokens({
        inputTokens: 10,
        outputTokens: 20,
        cacheCreationInputTokens: 30,
        cacheReadInputTokens: 40,
      }),
    ).toBe(100);
  });
});
