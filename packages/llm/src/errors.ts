/** Se lanza cuando la corrida ya consumió su tope duro de tokens. */
export class TokenBudgetExceededError extends Error {
  constructor(
    readonly runId: string,
    readonly consumed: number,
    readonly budget: number,
  ) {
    super(
      `La corrida ${runId} agotó su presupuesto de tokens: ${consumed} de ${budget}. ` +
        'No se harán más llamadas al LLM.',
    );
    this.name = 'TokenBudgetExceededError';
  }
}

/** El modelo devolvió algo que no valida contra el schema de salida del agente. */
export class AgentOutputParseError extends Error {
  constructor(
    readonly agentId: string,
    readonly issues: unknown,
    /**
     * El JSON que devolvió el modelo, si devolvió uno. Permite que el grafo lo
     * trate como un candidato con errores de schema y reintente con feedback.
     */
    readonly output: unknown = null,
  ) {
    super(`La salida de ${agentId} no valida contra su schema declarado.`);
    this.name = 'AgentOutputParseError';
  }
}

/** El clasificador de seguridad rechazó la petición (`stop_reason: "refusal"`). */
export class ModelRefusalError extends Error {
  constructor(
    readonly agentId: string,
    readonly category: string | null,
  ) {
    super(`El modelo rechazó la petición de ${agentId} (categoría: ${category ?? 'desconocida'}).`);
    this.name = 'ModelRefusalError';
  }
}
