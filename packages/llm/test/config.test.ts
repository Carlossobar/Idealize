import { describe, expect, it } from 'vitest';
import { AGENT_CONTRACTS, AgentId } from '@idealize/schemas';
import { defaultRoutes, loadRouterConfig } from '../src/index.js';

describe('defaultRoutes', () => {
  it('rutea cada agente al modelo que declara su contrato', () => {
    const routes = defaultRoutes();
    for (const agentId of AgentId.options) {
      expect(routes[agentId].model).toBe(AGENT_CONTRACTS[agentId].defaultModel);
    }
  });

  it('rutea todos los agentes declarados, sin dejar ninguno fuera', () => {
    expect(Object.keys(defaultRoutes()).sort()).toEqual([...AgentId.options].sort());
  });
});

describe('loadRouterConfig', () => {
  it('sin variables de entorno usa los modelos por defecto', () => {
    const config = loadRouterConfig({});
    expect(config.routes.A5_ARCHITECT.model).toBe('claude-opus-5-5');
    expect(config.promptCachingEnabled).toBe(true);
  });

  it('permite cambiar el modelo de un agente sin tocar código', () => {
    const config = loadRouterConfig({ IDEALIZE_MODEL_A5_ARCHITECT: 'claude-sonnet-5-5' });
    expect(config.routes.A5_ARCHITECT.model).toBe('claude-sonnet-5-5');
    // El resto no se mueve.
    expect(config.routes.A6_DOCWRITER.model).toBe('claude-opus-5-5');
  });

  it('falla al arrancar ante un id de modelo inválido, no a mitad de la corrida', () => {
    expect(() => loadRouterConfig({ IDEALIZE_MODEL_A1_DISCOVERY: 'claude-3-opus' })).toThrow(
      /no es un modelo válido/,
    );
  });

  it('permite subir el tope de tokens de salida de un agente', () => {
    const config = loadRouterConfig({ IDEALIZE_MAX_TOKENS_A3_APIDESIGNER: '32000' });
    expect(config.routes.A3_APIDESIGNER.maxTokens).toBe(32_000);
    expect(config.routes.A2_DATAMODEL.maxTokens).toBe(16_000);
  });

  it('falla al arrancar ante un tope de tokens inválido', () => {
    expect(() => loadRouterConfig({ IDEALIZE_MAX_TOKENS_A3_APIDESIGNER: '100000' })).toThrow(
      /no es un tope válido/,
    );
    expect(() => loadRouterConfig({ IDEALIZE_MAX_TOKENS_A3_APIDESIGNER: 'mucho' })).toThrow(
      /no es un tope válido/,
    );
  });

  it('ignora una variable vacía', () => {
    const config = loadRouterConfig({ IDEALIZE_MODEL_A1_DISCOVERY: '' });
    expect(config.routes.A1_DISCOVERY.model).toBe('claude-sonnet-5-5');
  });

  it('lee el tope de tokens del entorno', () => {
    expect(loadRouterConfig({ IDEALIZE_TOKEN_BUDGET_PER_RUN: '25000' }).tokenBudgetPerRun).toBe(
      25_000,
    );
  });

  it('permite apagar el prompt caching para depurar', () => {
    expect(loadRouterConfig({ IDEALIZE_PROMPT_CACHING: 'false' }).promptCachingEnabled).toBe(false);
  });

  it('rechaza un tope de tokens absurdamente bajo', () => {
    expect(() => loadRouterConfig({ IDEALIZE_TOKEN_BUDGET_PER_RUN: '10' })).toThrow();
  });
});
