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

/**
 * La salida llegó al tope de tokens y quedó cortada, sin JSON que validar. Es
 * un `AgentOutputParseError` para quien ya lo maneja, con un motivo que dice
 * qué ajustar: el tope del agente o, si ya está en el máximo, lo que se le pide.
 */
export class AgentOutputTruncatedError extends AgentOutputParseError {
  constructor(
    agentId: string,
    issues: unknown,
    readonly maxTokens: number,
  ) {
    super(agentId, issues, null);
    this.message =
      `La salida de ${agentId} llegó al tope de ${maxTokens} tokens y quedó cortada. ` +
      (maxTokens < 64_000
        ? `Se puede subir con IDEALIZE_MAX_TOKENS_${agentId} (hasta 64000).`
        : 'Ya es el tope máximo: hay que acotar lo que se le pide al agente.');
    this.name = 'AgentOutputTruncatedError';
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
