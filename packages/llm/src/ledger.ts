import type { AgentId, LlmCallRecord, ModelId, RunCostLedger } from '@idealize/schemas';
import { TokenBudgetExceededError } from './errors.js';
import { totalTokens } from './pricing.js';

/** Desglose de costo de un agente dentro de una corrida. */
export interface AgentCostBreakdown {
  agentId: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  models: ModelId[];
}

/**
 * Libro de costos de una corrida. Acumula cada llamada y hace cumplir el tope
 * duro de tokens. El desglose por agente es lo que exige el DoD de ID-11.
 */
export class CostLedger {
  private readonly records: LlmCallRecord[] = [];
  private consumedTokens = 0;
  private consumedCostUsd = 0;

  constructor(
    readonly runId: string,
    readonly tokenBudget: number,
  ) {
    if (tokenBudget < 1) {
      throw new Error('El tope de tokens por corrida debe ser positivo');
    }
  }

  /** Reconstruye el libro desde un estado persistido (reanudar tras reinicio). */
  static fromSnapshot(snapshot: RunCostLedger): CostLedger {
    const ledger = new CostLedger(snapshot.runId, snapshot.tokenBudget);
    for (const call of snapshot.calls) ledger.record(call);
    return ledger;
  }

  get consumed(): number {
    return this.consumedTokens;
  }

  get totalCostUsd(): number {
    return this.consumedCostUsd;
  }

  get remainingTokens(): number {
    return Math.max(0, this.tokenBudget - this.consumedTokens);
  }

  get exceeded(): boolean {
    return this.consumedTokens >= this.tokenBudget;
  }

  /**
   * Se llama antes de cada petición. Lanza si el tope ya se agotó, de modo que
   * una corrida desbocada se detiene en vez de vaciar el presupuesto del curso.
   */
  assertWithinBudget(): void {
    if (this.exceeded) {
      throw new TokenBudgetExceededError(this.runId, this.consumedTokens, this.tokenBudget);
    }
  }

  record(call: LlmCallRecord): void {
    this.records.push(call);
    this.consumedTokens += totalTokens(call.usage);
    this.consumedCostUsd += call.costUsd;
  }

  /** Desglose por agente, ordenado de más caro a más barato. */
  byAgent(): AgentCostBreakdown[] {
    const map = new Map<string, AgentCostBreakdown>();

    for (const call of this.records) {
      const current = map.get(call.agentId) ?? {
        agentId: call.agentId,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        models: [],
      };

      current.calls += 1;
      current.inputTokens += call.usage.inputTokens;
      current.outputTokens += call.usage.outputTokens;
      current.cacheReadTokens += call.usage.cacheReadInputTokens;
      current.cacheWriteTokens += call.usage.cacheCreationInputTokens;
      current.costUsd += call.costUsd;
      if (!current.models.includes(call.model)) current.models.push(call.model);

      map.set(call.agentId, current);
    }

    return [...map.values()].sort((a, b) => b.costUsd - a.costUsd);
  }

  /** Cuántos tokens de entrada se sirvieron desde caché, sobre el total de entrada. */
  cacheHitRate(): number {
    let cached = 0;
    let totalInput = 0;
    for (const call of this.records) {
      cached += call.usage.cacheReadInputTokens;
      totalInput +=
        call.usage.inputTokens +
        call.usage.cacheReadInputTokens +
        call.usage.cacheCreationInputTokens;
    }
    return totalInput === 0 ? 0 : cached / totalInput;
  }

  /** Snapshot serializable, para guardar en el checkpoint del grafo. */
  snapshot(): RunCostLedger {
    return {
      runId: this.runId,
      calls: [...this.records],
      totalCostUsd: this.consumedCostUsd,
      totalTokens: this.consumedTokens,
      tokenBudget: this.tokenBudget,
      budgetExceeded: this.exceeded,
    };
  }

  /** Desglose legible, para el log al cerrar una corrida. */
  formatBreakdown(): string {
    const lines = [
      `Corrida ${this.runId}`,
      `Tokens: ${this.consumedTokens} de ${this.tokenBudget} (quedan ${this.remainingTokens})`,
      `Costo total: USD ${this.consumedCostUsd.toFixed(4)}`,
      `Aciertos de caché: ${(this.cacheHitRate() * 100).toFixed(1)}%`,
      '',
      'Agente               Llamadas   Entrada   Salida     Caché      USD',
    ];

    for (const row of this.byAgent()) {
      lines.push(
        [
          row.agentId.padEnd(20),
          String(row.calls).padStart(8),
          String(row.inputTokens).padStart(10),
          String(row.outputTokens).padStart(9),
          String(row.cacheReadTokens).padStart(10),
          row.costUsd.toFixed(4).padStart(9),
        ].join(''),
      );
    }

    return lines.join('\n');
  }
}

export type { AgentId };
