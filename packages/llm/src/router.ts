import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { AgentId, EffortLevel, LlmCallRecord } from '@idealize/schemas';
import type { RouterConfig } from './config.js';
import { CostLedger } from './ledger.js';
import { AgentOutputParseError, AgentOutputTruncatedError, ModelRefusalError } from './errors.js';
import { describeIssues, type AgentErrorKind, type AgentErrorLog } from './error-log.js';
import { computeCostUsd } from './pricing.js';
import type { LlmTransport, SystemBlock } from './transport.js';

export interface InvokeParams<TSchema extends z.ZodType> {
  agentId: AgentId;
  /**
   * Prefijo estable del prompt: instrucciones del agente y catálogos. Es lo que
   * se cachea, así que no debe contener nada que cambie entre llamadas
   * (timestamps, ids de corrida, la idea del usuario).
   */
  stablePrefix: string;
  /** Datos del proyecto para esta llamada. No se cachea. */
  userContent: string;
  /** Schema de salida del contrato del agente. */
  outputSchema: TSchema;
  /** Intento dentro del ciclo especialista→validador. */
  attempt?: number;
  /** Sobrescribe el esfuerzo configurado, p. ej. bajarlo en un reintento. */
  effort?: EffortLevel;
}

export interface InvokeResult<TValue> {
  data: TValue;
  record: LlmCallRecord;
}

/**
 * Rutea cada agente a su modelo, aplica prompt caching sobre el prefijo
 * estable, valida la salida contra el schema del contrato y anota tokens y
 * costo en el libro de la corrida.
 */
export class LlmRouter {
  constructor(
    private readonly transport: LlmTransport,
    private readonly config: RouterConfig,
    private readonly ledger: CostLedger,
    /** Registro de salidas fallidas, para aprender de ellas. Opcional. */
    private readonly errorLog?: AgentErrorLog,
  ) {}

  /** Ruta configurada de un agente. */
  routeFor(agentId: AgentId) {
    const route = this.config.routes[agentId];
    if (!route) throw new Error(`No hay ruta configurada para el agente ${agentId}`);
    return route;
  }

  get costLedger(): CostLedger {
    return this.ledger;
  }

  async invoke<TSchema extends z.ZodType>(
    params: InvokeParams<TSchema>,
  ): Promise<InvokeResult<z.infer<TSchema>>> {
    // El tope duro se verifica antes de gastar, no después.
    this.ledger.assertWithinBudget();

    const route = this.routeFor(params.agentId);
    const effort = params.effort ?? route.effort;
    const attempt = params.attempt ?? 1;

    const system: SystemBlock[] = [
      { text: params.stablePrefix, cacheable: this.config.promptCachingEnabled },
    ];

    const startedAt = Date.now();
    const response = await this.transport.send({
      agentId: params.agentId,
      model: route.model,
      maxTokens: route.maxTokens,
      effort,
      system,
      userContent: params.userContent,
      outputSchema: params.outputSchema,
    });
    const latencyMs = Date.now() - startedAt;
    const at = new Date();

    // La llamada se anota aunque falle la validación: los tokens ya se gastaron.
    const record: LlmCallRecord = {
      callId: randomUUID(),
      runId: this.ledger.runId,
      agentId: params.agentId,
      model: route.model,
      effort,
      usage: response.usage,
      costUsd: computeCostUsd(route.model, response.usage, at),
      latencyMs,
      at: at.toISOString(),
      stopReason: response.stopReason,
      attempt,
    };
    this.ledger.record(record);

    const logError = (kind: AgentErrorKind, issues: ReturnType<typeof describeIssues> = []) =>
      this.errorLog?.record({
        at: record.at,
        runId: record.runId,
        agentId: params.agentId,
        model: route.model,
        attempt,
        kind,
        stopReason: response.stopReason,
        issues,
        context: {},
      });

    if (response.stopReason === 'refusal') {
      await logError('refusal');
      throw new ModelRefusalError(params.agentId, response.refusalCategory);
    }

    const parsed = params.outputSchema.safeParse(response.parsedOutput);
    if (!parsed.success) {
      if (response.parsedOutput !== null) {
        await logError('schema', describeIssues(parsed.error.issues, response.parsedOutput));
      } else {
        await logError(response.stopReason === 'max_tokens' ? 'truncated' : 'unparseable');
      }
      if (response.parsedOutput === null && response.stopReason === 'max_tokens') {
        throw new AgentOutputTruncatedError(params.agentId, parsed.error.issues, route.maxTokens);
      }
      throw new AgentOutputParseError(params.agentId, parsed.error.issues, response.parsedOutput);
    }

    return { data: parsed.data as z.infer<TSchema>, record };
  }
}
