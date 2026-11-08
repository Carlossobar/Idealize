import { describe, expect, it } from 'vitest';
import { AGENT_CONTRACTS, AgentId, ModelId, StageId } from '../src/index.js';
import { validApiSpec, validDataModel, validDiscovery, validUxSpec } from './fixtures.js';

const contracts = Object.values(AGENT_CONTRACTS);

describe('registro de contratos', () => {
  it('declara un contrato por cada agente de AgentId', () => {
    expect(Object.keys(AGENT_CONTRACTS).sort()).toEqual([...AgentId.options].sort());
  });

  it('cada contrato usa su propio id como clave del registro', () => {
    for (const [key, contract] of Object.entries(AGENT_CONTRACTS)) {
      expect(contract.id).toBe(key);
    }
  });

  it('todos declaran un modelo válido y al menos una etapa válida', () => {
    for (const contract of contracts) {
      expect(ModelId.safeParse(contract.defaultModel).success).toBe(true);
      expect(contract.stages.length).toBeGreaterThan(0);
      for (const stage of contract.stages) {
        expect(StageId.safeParse(stage).success).toBe(true);
      }
    }
  });

  it('todos exponen schema de entrada y de salida', () => {
    for (const contract of contracts) {
      expect(typeof contract.input.safeParse).toBe('function');
      expect(typeof contract.output.safeParse).toBe('function');
    }
  });

  it('rutea los agentes caros a Opus y el validador determinista a Haiku', () => {
    expect(AGENT_CONTRACTS.A5_ARCHITECT.defaultModel).toBe('claude-opus-5-5');
    expect(AGENT_CONTRACTS.A6_DOCWRITER.defaultModel).toBe('claude-opus-5-5');
    expect(AGENT_CONTRACTS.V1_CONSISTENCY.defaultModel).toBe('claude-haiku-5-5');
  });

  it('baja el esfuerzo en los agentes que clasifican o transcriben', () => {
    const bajos = Object.values(AGENT_CONTRACTS)
      .filter((contract) => contract.defaultEffort === 'low')
      .map((contract) => contract.id)
      .sort();
    expect(bajos).toEqual([
      'A3_APIDESIGNER',
      'A4_UXDESIGNER',
      'A6_DOCWRITER',
      'C1_COPILOT',
      'C2_TITLER',
      'V1_CONSISTENCY',
      'V2_BLOCKING',
    ]);
  });
});

const emptyFeedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };

describe('A1 Discovery', () => {
  const { input, output } = AGENT_CONTRACTS.A1_DISCOVERY;

  it('acepta una entrada con solo la idea informal', () => {
    const result = input.safeParse({
      title: 'Rotación de soporte',
      rawIdea: 'Algo para organizar turnos',
      feedback: emptyFeedback,
    });
    expect(result.success).toBe(true);
  });

  it('rechaza una idea vacía', () => {
    expect(input.safeParse({ title: 'X', rawIdea: '   ', feedback: emptyFeedback }).success).toBe(
      false,
    );
  });

  it('rechaza un cuarto intento: el ciclo corta en tres', () => {
    const result = input.safeParse({
      title: 'X',
      rawIdea: 'Idea',
      feedback: { ...emptyFeedback, attempt: 4 },
    });
    expect(result.success).toBe(false);
  });

  it('valida la salida de Discovery', () => {
    expect(output.safeParse(validDiscovery).success).toBe(true);
  });
});

describe('A3 ApiDesigner', () => {
  const { input } = AGENT_CONTRACTS.A3_APIDESIGNER;

  it('exige el modelo de datos aprobado como insumo', () => {
    const sinModelo = { discovery: validDiscovery, feedback: emptyFeedback };
    expect(input.safeParse(sinModelo).success).toBe(false);
  });

  it('acepta la entrada completa', () => {
    const result = input.safeParse({
      discovery: validDiscovery,
      dataModel: validDataModel,
      feedback: emptyFeedback,
    });
    expect(result.success).toBe(true);
  });
});

describe('A5 Architect', () => {
  const { input } = AGENT_CONTRACTS.A5_ARCHITECT;

  const catalogEntry = (id: string) => ({
    id,
    version: 1,
    name: id,
    topology: 'desacoplada',
    deploymentModel: 'contenedores',
    summary: 'Resumen de la arquitectura',
    scores: {
      'escala-esperada': 3,
      'complejidad-de-dominio': 3,
      'cargas-asincronas': 3,
      'madurez-operacional': 3,
      'sensibilidad-a-costo': 3,
      portabilidad: 3,
    },
    antipatterns: ['No usar para equipos sin operación'],
    tradeoffs: ['Mayor costo operacional'],
  });

  const fullCatalog = [
    'monolito-tradicional',
    'cliente-servidor-desacoplado',
    'microservicios',
    'serverless-baas',
    'contenedores-gestionados',
  ].map(catalogEntry);

  it('acepta un catálogo de exactamente cinco arquitecturas', () => {
    const result = input.safeParse({
      discovery: validDiscovery,
      dataModel: validDataModel,
      apiSpec: validApiSpec,
      uxSpec: validUxSpec,
      catalog: fullCatalog,
      feedback: emptyFeedback,
    });
    expect(result.success).toBe(true);
  });

  it('rechaza un catálogo incompleto', () => {
    const result = input.safeParse({
      discovery: validDiscovery,
      dataModel: validDataModel,
      apiSpec: validApiSpec,
      uxSpec: validUxSpec,
      catalog: fullCatalog.slice(0, 4),
      feedback: emptyFeedback,
    });
    expect(result.success).toBe(false);
  });
});

describe('V2 BlockingGate', () => {
  const { output } = AGENT_CONTRACTS.V2_BLOCKING;

  it('acepta un veredicto que bloquea con una pregunta bloqueante', () => {
    const result = output.safeParse({
      passed: false,
      findings: [],
      openQuestions: [
        {
          id: 'multi-tenant',
          stage: 'data-model',
          question: '¿Varias organizaciones comparten la misma base?',
          severity: 'blocking',
          rationale: 'Cambia la PK de todas las entidades',
          suggestedAnswers: ['Una organización', 'Varias organizaciones'],
          fallbackAssumption: null,
          answer: null,
          answeredBy: null,
          answeredAt: null,
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('rechaza una severidad fuera de bloqueante/diferible', () => {
    const result = output.safeParse({
      passed: false,
      findings: [],
      openQuestions: [
        {
          id: 'x',
          stage: 'data-model',
          question: '¿?',
          severity: 'importante',
          rationale: 'r',
          suggestedAnswers: [],
          fallbackAssumption: null,
          answer: null,
          answeredBy: null,
          answeredAt: null,
        },
      ],
    });
    expect(result.success).toBe(false);
  });
});
