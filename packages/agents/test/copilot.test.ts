import { describe, expect, it } from 'vitest';
import { CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import { CopilotReply, DataModel, type CopilotInput } from '@idealize/schemas';
import {
  DemoTransport,
  MAX_HISTORY_TURNS,
  askCopilot,
  demoCopilotReply,
  renderCopilotContent,
  stageExecutionFromEnv,
} from '../src/index.js';
import { GOLDEN, RUN_ID, clone } from './helpers.js';

const base = (cambios: Partial<CopilotInput> = {}): CopilotInput => ({
  project: {
    title: 'Rotación de soporte',
    rawIdea: 'Turnos de soporte que hoy se arman en una planilla.',
  },
  documentNames: [],
  approved: {},
  stage: null,
  candidate: null,
  history: [],
  sources: [],
  sourceBrief: null,
  question: '¿Está bien el modelo?',
  ...cambios,
});

const router = () =>
  new LlmRouter(new DemoTransport(), loadRouterConfig({}), new CostLedger(RUN_ID, 500_000));

describe('contexto del copiloto', () => {
  it('incluye la idea, los documentos, las secciones aprobadas, la propuesta y la pregunta', () => {
    const texto = renderCopilotContent(
      base({
        documentNames: ['acta.pdf'],
        approved: { discovery: GOLDEN.a1[0]!.output },
        stage: 'data-model',
        candidate: GOLDEN.a2,
      }),
    );
    expect(texto).toContain('Turnos de soporte');
    expect(texto).toContain('acta.pdf');
    expect(texto).toContain('## Sección aprobada: discovery');
    expect(texto).toContain('## Propuesta en revisión');
    expect(texto).toContain('Etapa que la persona está mirando: data-model');
    expect(texto.trimEnd().endsWith('¿Está bien el modelo?')).toBe(true);
  });

  it('manda solo los últimos turnos de la conversación', () => {
    const history = Array.from({ length: MAX_HISTORY_TURNS + 5 }, (_, i) => ({
      role: 'user' as const,
      content: `mensaje número ${i}`,
    }));
    const texto = renderCopilotContent(base({ history }));
    expect(texto).not.toContain('mensaje número 4\n');
    expect(texto).toContain(`mensaje número ${MAX_HISTORY_TURNS + 4}`);
  });

  it('recorta una sección enorme en vez de mandarla entera', () => {
    const texto = renderCopilotContent(
      base({ approved: { documents: { texto: 'x'.repeat(50_000) } } }),
    );
    expect(texto).toContain('[recortado: la sección sigue]');
    expect(texto.length).toBeLessThan(30_000);
  });
});

describe('copiloto en modo demo', () => {
  it('responde con una salida válida y avisa que es una demo', async () => {
    const respuesta = await askCopilot(router(), base());
    expect(CopilotReply.safeParse(respuesta).success).toBe(true);
    expect(respuesta.answer).toMatch(/Modo demo/);
    expect(respuesta.followUps.length).toBeGreaterThan(0);
  });

  it('cuenta las tablas de la propuesta y sugiere un índice para una FK sin índice', () => {
    const modelo = DataModel.parse(clone(GOLDEN.a2));
    modelo.indexes = [];
    const relacion = modelo.relationships.find((r) => r.foreignKeyAttributeId);
    const respuesta = demoCopilotReply(
      renderCopilotContent(base({ stage: 'data-model', candidate: modelo })),
    );

    expect(respuesta.answer).toContain(`${modelo.entities.length} tablas`);
    expect(relacion).toBeDefined();
    expect(respuesta.suggestion).toMatchObject({ kind: 'cambio' });
    // La propuesta está en revisión: la sugerencia se puede devolver al agente.
    expect(respuesta.suggestion?.changeRequest).toMatch(/Agrega un índice/);
  });

  it('sobre una sección ya aprobada sugiere, pero no arma una nota para el agente', () => {
    const modelo = DataModel.parse(clone(GOLDEN.a2));
    modelo.indexes = [];
    const respuesta = demoCopilotReply(
      renderCopilotContent(base({ stage: 'data-model', approved: { dataModel: modelo } })),
    );
    expect(respuesta.suggestion?.changeRequest).toBeNull();
  });

  it('sin contenido de la etapa, lo dice en vez de inventar', () => {
    const respuesta = demoCopilotReply(renderCopilotContent(base({ stage: 'api-design' })));
    expect(respuesta.answer).toMatch(/Todavía no veo contenido/);
    expect(respuesta.suggestion).toBeNull();
  });

  it('señala un endpoint sin errores declarados', () => {
    const api = clone(GOLDEN.a3) as { endpoints: { responses: { status: number }[] }[] };
    api.endpoints[0]!.responses = api.endpoints[0]!.responses.filter((r) => r.status < 400);
    const respuesta = demoCopilotReply(
      renderCopilotContent(base({ stage: 'api-design', candidate: api })),
    );
    expect(respuesta.suggestion).toMatchObject({ kind: 'riesgo' });
  });

  it('la fábrica del entorno expone el copiloto sobre el transporte de demo', async () => {
    const fabrica = stageExecutionFromEnv({ LLM_PROVIDER: 'demo' });
    const respuesta = await fabrica.copilot.ask(
      base({ stage: 'architecture', approved: { architecture: GOLDEN.a5 } }),
    );
    expect(respuesta.answer).toMatch(/arquitectura elegida/);
  });
});
