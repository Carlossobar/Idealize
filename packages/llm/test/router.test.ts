import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AgentOutputParseError,
  AgentOutputTruncatedError,
  CostLedger,
  LlmRouter,
  ModelRefusalError,
  TokenBudgetExceededError,
  loadRouterConfig,
} from '../src/index.js';
import { FakeTransport } from './fake-transport.js';

const RUN_ID = '66666666-6666-4666-8666-666666666666';
const OutputSchema = z.object({ resumen: z.string().min(1), confianza: z.number().min(0).max(1) });
const validOutput = { resumen: 'Un resumen del problema', confianza: 0.8 };

function build(options: { budget?: number; env?: Record<string, string> } = {}) {
  const transport = new FakeTransport();
  const config = loadRouterConfig(options.env ?? {});
  const ledger = new CostLedger(RUN_ID, options.budget ?? 100_000);
  return { transport, ledger, router: new LlmRouter(transport, config, ledger) };
}

const baseCall = {
  stablePrefix: 'Eres A1 Discovery. Sigue estas instrucciones estables.',
  userContent: 'La idea del usuario para esta corrida.',
  outputSchema: OutputSchema,
};

describe('ruteo por agente', () => {
  it('usa el modelo configurado para el agente, no uno fijo en el código', async () => {
    const { transport, router } = build();
    transport.enqueue({ output: validOutput });
    await router.invoke({ agentId: 'A5_ARCHITECT', ...baseCall });
    expect(transport.requests[0]!.model).toBe('claude-opus-5-5');
  });

  it('respeta el override de entorno', async () => {
    const { transport, router } = build({
      env: { IDEALIZE_MODEL_A5_ARCHITECT: 'claude-haiku-4-5' },
    });
    transport.enqueue({ output: validOutput });
    await router.invoke({ agentId: 'A5_ARCHITECT', ...baseCall });
    expect(transport.requests[0]!.model).toBe('claude-haiku-4-5');
  });

  it('routeFor expone la ruta configurada', () => {
    const { router } = build();
    expect(router.routeFor('V1_CONSISTENCY').model).toBe('claude-haiku-5-5');
  });
});

describe('prompt caching', () => {
  it('marca el prefijo estable como cacheable y deja fuera lo volátil', async () => {
    const { transport, router } = build();
    transport.enqueue({ output: validOutput });
    await router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall });

    const request = transport.requests[0]!;
    expect(request.system).toEqual([{ text: baseCall.stablePrefix, cacheable: true }]);
    // Los datos de la corrida viajan en el mensaje, después del punto de caché.
    expect(request.userContent).toBe(baseCall.userContent);
  });

  it('no marca caché cuando está desactivada', async () => {
    const { transport, router } = build({ env: { IDEALIZE_PROMPT_CACHING: 'false' } });
    transport.enqueue({ output: validOutput });
    await router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall });
    expect(transport.requests[0]!.system[0]!.cacheable).toBe(false);
  });
});

describe('telemetría de costo', () => {
  it('anota la llamada en el libro con su costo calculado', async () => {
    const { transport, router, ledger } = build();
    transport.enqueue({
      output: validOutput,
      usage: { inputTokens: 2_000, outputTokens: 1_000 },
    });

    const { record } = await router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall });

    expect(record.agentId).toBe('A1_DISCOVERY');
    expect(record.usage.inputTokens).toBe(2_000);
    expect(record.costUsd).toBeGreaterThan(0);
    expect(ledger.consumed).toBe(3_000);
  });

  it('emite un desglose por agente al cabo de varias llamadas', async () => {
    const { transport, router, ledger } = build();
    transport.enqueue({ output: validOutput }).enqueue({ output: validOutput });

    await router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall });
    await router.invoke({ agentId: 'A5_ARCHITECT', ...baseCall });

    const rows = ledger.byAgent();
    expect(rows.map((r) => r.agentId).sort()).toEqual(['A1_DISCOVERY', 'A5_ARCHITECT']);
    // Opus es más caro que Sonnet con el mismo consumo, así que encabeza.
    expect(rows[0]!.agentId).toBe('A5_ARCHITECT');
  });

  it('registra el número de intento del ciclo especialista→validador', async () => {
    const { transport, router } = build();
    transport.enqueue({ output: validOutput });
    const { record } = await router.invoke({ agentId: 'A2_DATAMODEL', attempt: 2, ...baseCall });
    expect(record.attempt).toBe(2);
  });
});

describe('tope duro de tokens', () => {
  it('rechaza la llamada cuando el presupuesto ya se agotó', async () => {
    const { transport, router } = build({ budget: 1_500 });
    transport.enqueue({ output: validOutput }).enqueue({ output: validOutput });

    await router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall }); // 1500 tokens
    await expect(router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall })).rejects.toThrow(
      TokenBudgetExceededError,
    );
  });

  it('no consume una respuesta del transporte si ya cortó', async () => {
    const { transport, router } = build({ budget: 1_500 });
    transport.enqueue({ output: validOutput }).enqueue({ output: validOutput });

    await router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall });
    await expect(router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall })).rejects.toThrow();
    // La segunda petición nunca salió.
    expect(transport.requests).toHaveLength(1);
  });
});

describe('validación de la salida', () => {
  it('devuelve los datos ya parseados contra el schema del contrato', async () => {
    const { transport, router } = build();
    transport.enqueue({ output: validOutput });
    const { data } = await router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall });
    expect(data).toEqual(validOutput);
  });

  it('lanza si el modelo devolvió algo que no cumple el schema', async () => {
    const { transport, router } = build();
    transport.enqueue({ output: { resumen: '', confianza: 5 } });
    await expect(router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall })).rejects.toThrow(
      AgentOutputParseError,
    );
  });

  it('una salida cortada por el tope dice cuál tope subir', async () => {
    const { transport, router } = build();
    transport.enqueue({ output: null, stopReason: 'max_tokens' });
    const fallo = router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall });
    await expect(fallo).rejects.toThrow(AgentOutputTruncatedError);
    await expect(fallo).rejects.toThrow(/tope de 64000 tokens.*tope máximo/);
    // Sigue siendo un error de salida para quien ya los maneja.
    await expect(fallo).rejects.toThrow(AgentOutputParseError);
  });

  it('con un tope bajo el máximo, dice qué variable lo sube', async () => {
    const { transport, router } = build({ env: { IDEALIZE_MAX_TOKENS_A1_DISCOVERY: '32000' } });
    transport.enqueue({ output: null, stopReason: 'max_tokens' });
    await expect(router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall })).rejects.toThrow(
      /tope de 32000 tokens.*IDEALIZE_MAX_TOKENS_A1_DISCOVERY/,
    );
  });

  it('cobra igual los tokens de una salida inválida: ya se gastaron', async () => {
    const { transport, router, ledger } = build();
    transport.enqueue({ output: { basura: true } });
    await expect(router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall })).rejects.toThrow();
    expect(ledger.consumed).toBeGreaterThan(0);
    expect(ledger.byAgent()[0]!.agentId).toBe('A1_DISCOVERY');
  });
});

describe('rechazo del modelo', () => {
  it('convierte stop_reason refusal en un error tipado', async () => {
    const { transport, router } = build();
    transport.enqueue({ output: null, stopReason: 'refusal', refusalCategory: 'cyber' });
    await expect(router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall })).rejects.toThrow(
      ModelRefusalError,
    );
  });

  it('anota el rechazo en el libro antes de lanzar', async () => {
    const { transport, router, ledger } = build();
    transport.enqueue({ output: null, stopReason: 'refusal', refusalCategory: 'bio' });
    await expect(router.invoke({ agentId: 'A1_DISCOVERY', ...baseCall })).rejects.toThrow();
    expect(ledger.snapshot().calls[0]!.stopReason).toBe('refusal');
  });
});
