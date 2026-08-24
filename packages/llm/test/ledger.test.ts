import { describe, expect, it } from 'vitest';
import type { LlmCallRecord } from '@idealize/schemas';
import { CostLedger, TokenBudgetExceededError } from '../src/index.js';

const RUN_ID = '44444444-4444-4444-8444-444444444444';

function call(overrides: Partial<LlmCallRecord> = {}): LlmCallRecord {
  return {
    callId: '55555555-5555-4555-8555-555555555555',
    runId: RUN_ID,
    agentId: 'A1_DISCOVERY',
    model: 'claude-sonnet-5',
    effort: 'high',
    usage: {
      inputTokens: 100,
      outputTokens: 50,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
    },
    costUsd: 0.001,
    latencyMs: 1200,
    at: '2026-08-23T12:00:00.000Z',
    stopReason: 'end_turn',
    attempt: 1,
    ...overrides,
  };
}

describe('CostLedger', () => {
  it('rechaza un tope no positivo', () => {
    expect(() => new CostLedger(RUN_ID, 0)).toThrow();
  });

  it('acumula tokens y costo', () => {
    const ledger = new CostLedger(RUN_ID, 10_000);
    ledger.record(call());
    ledger.record(call({ costUsd: 0.002 }));
    expect(ledger.consumed).toBe(300);
    expect(ledger.totalCostUsd).toBeCloseTo(0.003, 6);
    expect(ledger.remainingTokens).toBe(9_700);
  });

  it('deja pasar mientras quede presupuesto', () => {
    const ledger = new CostLedger(RUN_ID, 10_000);
    ledger.record(call());
    expect(() => ledger.assertWithinBudget()).not.toThrow();
  });

  it('corta cuando se alcanza el tope duro', () => {
    const ledger = new CostLedger(RUN_ID, 150);
    ledger.record(call()); // 150 tokens
    expect(ledger.exceeded).toBe(true);
    expect(() => ledger.assertWithinBudget()).toThrow(TokenBudgetExceededError);
  });

  it('el error dice cuánto se consumió y cuál era el tope', () => {
    const ledger = new CostLedger(RUN_ID, 150);
    ledger.record(call());
    try {
      ledger.assertWithinBudget();
      expect.unreachable('debió lanzar');
    } catch (error) {
      expect(error).toBeInstanceOf(TokenBudgetExceededError);
      const typed = error as TokenBudgetExceededError;
      expect(typed.consumed).toBe(150);
      expect(typed.budget).toBe(150);
    }
  });
});

describe('desglose por agente', () => {
  const ledger = new CostLedger(RUN_ID, 100_000);
  ledger.record(call({ agentId: 'A1_DISCOVERY', costUsd: 0.01 }));
  ledger.record(call({ agentId: 'A1_DISCOVERY', costUsd: 0.02 }));
  ledger.record(call({ agentId: 'A5_ARCHITECT', model: 'claude-opus-5', costUsd: 0.5 }));
  ledger.record(call({ agentId: 'V1_CONSISTENCY', model: 'claude-haiku-4-5', costUsd: 0.001 }));

  it('agrupa las llamadas por agente', () => {
    const rows = ledger.byAgent();
    expect(rows).toHaveLength(3);
    const discovery = rows.find((r) => r.agentId === 'A1_DISCOVERY')!;
    expect(discovery.calls).toBe(2);
    expect(discovery.costUsd).toBeCloseTo(0.03, 6);
  });

  it('ordena de más caro a más barato para que el gasto salte a la vista', () => {
    expect(ledger.byAgent().map((r) => r.agentId)).toEqual([
      'A5_ARCHITECT',
      'A1_DISCOVERY',
      'V1_CONSISTENCY',
    ]);
  });

  it('registra qué modelos usó cada agente', () => {
    const architect = ledger.byAgent().find((r) => r.agentId === 'A5_ARCHITECT')!;
    expect(architect.models).toEqual(['claude-opus-5']);
  });

  it('el desglose formateado nombra a cada agente y el total', () => {
    const text = ledger.formatBreakdown();
    expect(text).toContain('A5_ARCHITECT');
    expect(text).toContain('V1_CONSISTENCY');
    expect(text).toContain('Costo total');
  });
});

describe('tasa de aciertos de caché', () => {
  it('es 0 cuando nunca se leyó de caché', () => {
    const ledger = new CostLedger(RUN_ID, 100_000);
    ledger.record(call());
    expect(ledger.cacheHitRate()).toBe(0);
  });

  it('es 0 sin llamadas, en vez de dividir por cero', () => {
    expect(new CostLedger(RUN_ID, 100_000).cacheHitRate()).toBe(0);
  });

  it('cuenta los tokens servidos desde caché sobre el total de entrada', () => {
    const ledger = new CostLedger(RUN_ID, 100_000);
    ledger.record(
      call({
        usage: {
          inputTokens: 200,
          outputTokens: 10,
          cacheCreationInputTokens: 0,
          cacheReadInputTokens: 800,
        },
      }),
    );
    expect(ledger.cacheHitRate()).toBeCloseTo(0.8, 6);
  });
});

describe('snapshot y reanudación', () => {
  it('el snapshot refleja el estado acumulado', () => {
    const ledger = new CostLedger(RUN_ID, 10_000);
    ledger.record(call());
    const snapshot = ledger.snapshot();
    expect(snapshot.totalTokens).toBe(150);
    expect(snapshot.budgetExceeded).toBe(false);
    expect(snapshot.calls).toHaveLength(1);
  });

  it('reconstruye el libro sin perder el gasto previo', () => {
    const original = new CostLedger(RUN_ID, 10_000);
    original.record(call());
    original.record(call());

    const restored = CostLedger.fromSnapshot(original.snapshot());
    expect(restored.consumed).toBe(original.consumed);
    expect(restored.totalCostUsd).toBeCloseTo(original.totalCostUsd, 6);
    expect(restored.byAgent()).toEqual(original.byAgent());
  });
});
