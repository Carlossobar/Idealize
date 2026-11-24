import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { AgentOutputParseError, CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import type { LlmRequest, LlmResponse, LlmTransport } from '@idealize/llm';
import { GeneratedDocuments, type ValidationVerdict } from '@idealize/schemas';
import {
  LlmStageExecution,
  MissingApprovedStageError,
  UnimplementedStageError,
  V1_PREFIX,
  V2_PREFIX,
  a2DataModel,
  type ExecutionOptions,
} from '../src/index.js';
import { GOLDEN, RUN_ID, clone, fullState, stateWith } from './helpers.js';

/**
 * El transporte no sabe qué agente lo llama, pero sí qué prefijo estable
 * recibió: es lo que distingue a un especialista de V1 y de V2 sin acoplar el
 * doble al router.
 */
class FakeTransport implements LlmTransport {
  readonly requests: LlmRequest<z.ZodType>[] = [];

  constructor(
    private readonly outputs: {
      specialist: unknown;
      v1?: ValidationVerdict;
      v2?: ValidationVerdict;
    },
  ) {}

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    this.requests.push(request as LlmRequest<z.ZodType>);
    const prefix = request.system[0]!.text;
    const output =
      prefix === V1_PREFIX
        ? (this.outputs.v1 ?? APRUEBA)
        : prefix === V2_PREFIX
          ? (this.outputs.v2 ?? APRUEBA)
          : this.outputs.specialist;

    return {
      parsedOutput: output as z.infer<TSchema>,
      usage: {
        inputTokens: 4_000,
        outputTokens: 2_000,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
      stopReason: 'end_turn',
      refusalCategory: null,
      model: request.model,
    };
  }

  /** Prefijos estables con los que se llamó al modelo, en orden. */
  get calledPrefixes(): string[] {
    return this.requests.map((request) => request.system[0]!.text);
  }
}

const APRUEBA: ValidationVerdict = { passed: true, findings: [], openQuestions: [] };

function build(
  outputs: { specialist: unknown; v1?: ValidationVerdict; v2?: ValidationVerdict },
  options: ExecutionOptions = {},
) {
  const transport = new FakeTransport(outputs);
  const ledger = new CostLedger(RUN_ID, 500_000);
  const router = new LlmRouter(transport, loadRouterConfig({}), ledger);
  return { transport, ledger, execution: new LlmStageExecution(router, options) };
}

/** Ejecución sin llamadas al modelo en la validación: solo reglas deterministas. */
function buildDeterminista(specialist: unknown) {
  return build({ specialist }, { semanticValidation: false });
}

const feedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };
const estadoConDiscovery = () => stateWith({ discovery: GOLDEN.a1[0].output });

describe('runSpecialist', () => {
  it('rutea la etapa a su especialista y devuelve quién la produjo', async () => {
    const { execution } = buildDeterminista(GOLDEN.a2);
    const result = await execution.runSpecialist({
      stage: 'data-model',
      state: estadoConDiscovery(),
      feedback,
    });
    expect(result.producedBy).toBe('A2_DATAMODEL');
  });

  it('una salida fuera de contrato pasa como candidato si queda un reintento', async () => {
    const { execution } = buildDeterminista({ entities: [] });
    const result = await execution.runSpecialist({
      stage: 'data-model',
      state: estadoConDiscovery(),
      feedback,
    });
    // `validate` la convierte en hallazgos SCHEMA y el grafo reintenta.
    expect(result).toEqual({ value: { entities: [] }, producedBy: 'A2_DATAMODEL' });
  });

  it('en el último intento una salida fuera de contrato lanza: no puede llegar al gate', async () => {
    const { execution } = buildDeterminista({ entities: [] });
    await expect(
      execution.runSpecialist({
        stage: 'data-model',
        state: estadoConDiscovery(),
        feedback: { ...feedback, attempt: 2 },
      }),
    ).rejects.toThrow(AgentOutputParseError);
  });

  it('usa el modelo configurado para ese agente y su prefijo estable', async () => {
    const { transport, execution } = buildDeterminista(GOLDEN.a2);
    await execution.runSpecialist({
      stage: 'data-model',
      state: estadoConDiscovery(),
      feedback,
    });

    const request = transport.requests[0]!;
    expect(request.model).toBe('claude-sonnet-5-5');
    expect(request.system[0]!.text).toBe(a2DataModel.stablePrefix);
    expect(request.system[0]!.cacheable).toBe(true);
  });

  it('manda los datos del proyecto en el mensaje, fuera del prefijo cacheado', async () => {
    const { transport, execution } = buildDeterminista(GOLDEN.a2);
    await execution.runSpecialist({
      stage: 'data-model',
      state: estadoConDiscovery(),
      feedback,
    });

    const request = transport.requests[0]!;
    expect(request.userContent).toContain('rotación');
    expect(request.system[0]!.text).not.toContain('rotación');
  });

  it('anota el costo de la llamada en el libro de la corrida', async () => {
    const { ledger, execution } = buildDeterminista(GOLDEN.a2);
    await execution.runSpecialist({
      stage: 'data-model',
      state: estadoConDiscovery(),
      feedback,
    });
    expect(ledger.byAgent()[0]!.agentId).toBe('A2_DATAMODEL');
    expect(ledger.totalCostUsd).toBeGreaterThan(0);
  });

  it('falla con un error claro si la etapa anterior no fue aprobada', async () => {
    const { execution } = buildDeterminista(GOLDEN.a2);
    await expect(
      execution.runSpecialist({ stage: 'data-model', state: stateWith({}), feedback }),
    ).rejects.toThrow(MissingApprovedStageError);
  });

  it('rutea la etapa architecture a A5 Architect', async () => {
    const { execution } = buildDeterminista(GOLDEN.a5);
    const result = await execution.runSpecialist({
      stage: 'architecture',
      state: fullState(),
      feedback,
    });
    expect(result.producedBy).toBe('A5_ARCHITECT');
  });

  it('falla con un error claro en una etapa cuyo agente no existe', async () => {
    const { execution } = buildDeterminista(GOLDEN.a2);
    await expect(
      execution.runSpecialist({
        stage: 'etapa-inexistente' as unknown as import('@idealize/schemas').StageId,
        state: fullState(),
        feedback,
      }),
    ).rejects.toThrow(UnimplementedStageError);
  });
});

describe('validate — capas deterministas', () => {
  it('aprueba un candidato coherente', async () => {
    const { execution } = buildDeterminista(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });
    expect(verdict.passed).toBe(true);
    expect(verdict.findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('convierte los postchecks fallidos en hallazgos', async () => {
    const roto = clone(GOLDEN.a2) as { relationships: { toEntityId: string }[] };
    roto.relationships[0]!.toEntityId = 'departamento';

    const { execution } = buildDeterminista(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: roto,
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.findings[0]!.detectedBy).toBe('deterministic');
    expect(verdict.findings.map((f) => f.message).join(' ')).toContain('departamento');
  });

  it('rechaza un candidato que ni siquiera valida contra el schema', async () => {
    const { execution } = buildDeterminista(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: { entities: [] },
    });
    expect(verdict.passed).toBe(false);
    expect(verdict.findings[0]!.code).toBe('SCHEMA');
    // El hallazgo dice qué puso el modelo, para que el reintento lo corrija.
    expect(verdict.findings[0]!.message).toContain('(recibido: [])');
  });

  it('aplica también las reglas entre etapas, no solo el postcheck de la etapa', async () => {
    // El postcheck de A4 no mira si la API autoriza al rol que ve la pantalla;
    // esa contradicción solo se ve con las dos secciones a la vista.
    const uxRoto = clone(GOLDEN.a4);
    uxRoto.screens[0]!.consumesEndpointIds = ['endpoint-que-no-existe'];

    const { execution } = buildDeterminista(GOLDEN.a4);
    const verdict = await execution.validate({
      stage: 'frontend-design',
      state: fullState(),
      candidate: uxRoto,
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.findings.map((f) => f.code)).toContain('PANTALLA_SIN_ENDPOINT');
  });

  it('un error que ya estaba en las secciones aprobadas no hace reintentar a otra etapa', async () => {
    // Las pantallas aprobadas ya consumen un endpoint inexistente: A5 no puede
    // arreglarlo, así que en arquitectura queda como aviso.
    const estado = fullState();
    estado.uxSpec!.value.screens[0]!.consumesEndpointIds = ['endpoint-que-no-existe'];

    const { execution } = buildDeterminista(GOLDEN.a5);
    const verdict = await execution.validate({
      stage: 'architecture',
      state: estado,
      candidate: GOLDEN.a5,
    });

    expect(verdict.passed).toBe(true);
    const heredado = verdict.findings.find((f) => f.code === 'PANTALLA_SIN_ENDPOINT');
    expect(heredado?.severity).toBe('warning');
  });

  it('no gasta tokens cuando las reglas deterministas ya encontraron un error', async () => {
    const roto = clone(GOLDEN.a2) as { relationships: { toEntityId: string }[] };
    roto.relationships[0]!.toEntityId = 'departamento';

    const { transport, execution } = build({ specialist: GOLDEN.a2 });
    await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: roto,
    });

    expect(transport.requests).toEqual([]);
  });
});

describe('validate — V1 semántico y V2', () => {
  it('llama primero a V1 y después a V2 cuando lo determinista pasa', async () => {
    const { transport, execution } = build({ specialist: GOLDEN.a2 });
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });

    expect(transport.calledPrefixes).toEqual([V1_PREFIX, V2_PREFIX]);
    expect(verdict.passed).toBe(true);
  });

  it('rutea V1 a Haiku, que es lo que lo hace barato', async () => {
    const { transport, execution } = build({ specialist: GOLDEN.a2 });
    await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });
    expect(transport.requests[0]!.model).toBe('claude-haiku-5-5');
  });

  it('un hallazgo semántico detiene la etapa y no se llega a V2', async () => {
    const v1: ValidationVerdict = {
      passed: false,
      findings: [
        {
          id: 'modelo-no-soporta-recorrido-1',
          detectedBy: 'semantic',
          code: 'MODELO_NO_SOPORTA_RECORRIDO',
          message: 'El recorrido exige historial de cambios y ninguna entidad lo guarda.',
          severity: 'error',
          refs: [{ kind: 'entity', id: 'rotacion' }],
          suggestedFix: 'Agrega la entidad de historial.',
        },
      ],
      openQuestions: [],
    };

    const { transport, execution } = build({ specialist: GOLDEN.a2, v1 });
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.findings.map((f) => f.code)).toContain('MODELO_NO_SOPORTA_RECORRIDO');
    expect(transport.calledPrefixes).toEqual([V1_PREFIX]);
  });

  it('un aviso semántico no detiene la etapa', async () => {
    const v1: ValidationVerdict = {
      passed: true,
      findings: [
        {
          id: 'metrica-sin-soporte-1',
          detectedBy: 'semantic',
          code: 'METRICA_SIN_SOPORTE',
          message: 'La métrica de tiempo de alta no se puede medir con lo que se guarda.',
          severity: 'warning',
          refs: [{ kind: 'requirement', id: 'alta-rapida' }],
          suggestedFix: null,
        },
      ],
      openQuestions: [],
    };

    const { execution } = build({ specialist: GOLDEN.a2, v1 });
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });

    expect(verdict.passed).toBe(true);
    expect(verdict.findings).toHaveLength(1);
  });

  it('una pregunta bloqueante de V2 detiene la etapa', async () => {
    const v2: ValidationVerdict = {
      passed: false,
      findings: [],
      openQuestions: [
        {
          id: 'multi-organizacion',
          stage: 'data-model',
          question: '¿Varias organizaciones comparten la misma base?',
          severity: 'blocking',
          rationale: 'Cambia la clave primaria de todas las entidades.',
          suggestedAnswers: ['Una sola', 'Varias'],
          fallbackAssumption: null,
          answer: null,
          answeredBy: null,
          answeredAt: null,
        },
      ],
    };

    const { execution } = build({ specialist: GOLDEN.a2, v2 });
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.openQuestions).toHaveLength(1);
    expect(verdict.openQuestions[0]!.severity).toBe('blocking');
  });

  it('una pregunta diferible se anota pero deja avanzar', async () => {
    const v2: ValidationVerdict = {
      passed: true,
      findings: [],
      openQuestions: [
        {
          id: 'orden-por-defecto',
          stage: 'data-model',
          question: '¿Cómo se ordena la lista por defecto?',
          severity: 'deferrable',
          rationale: 'Solo afecta la presentación.',
          suggestedAnswers: ['Por fecha', 'Por nombre'],
          fallbackAssumption: 'Se asume orden por fecha descendente.',
          answer: null,
          answeredBy: null,
          answeredAt: null,
        },
      ],
    };

    const { execution } = build({ specialist: GOLDEN.a2, v2 });
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });

    expect(verdict.passed).toBe(true);
    expect(verdict.openQuestions[0]!.fallbackAssumption).not.toBeNull();
  });

  it('no vuelve a bloquear con una pregunta que el usuario ya respondió', async () => {
    const v2: ValidationVerdict = {
      passed: false,
      findings: [],
      openQuestions: [
        {
          id: 'multi-organizacion',
          stage: 'data-model',
          question: '¿Varias organizaciones comparten la misma base?',
          severity: 'blocking',
          rationale: 'Cambia la clave primaria.',
          suggestedAnswers: [],
          fallbackAssumption: null,
          answer: null,
          answeredBy: null,
          answeredAt: null,
        },
      ],
    };

    const state = estadoConDiscovery();
    state.openQuestions = [{ ...v2.openQuestions[0]!, answer: 'Una sola organización' }];

    const { execution } = build({ specialist: GOLDEN.a2, v2 });
    const verdict = await execution.validate({
      stage: 'data-model',
      state,
      candidate: GOLDEN.a2,
    });

    expect(verdict.passed).toBe(true);
    expect(verdict.openQuestions).toEqual([]);
  });

  it('la validación semántica se puede apagar entera', async () => {
    const { transport, execution } = buildDeterminista(GOLDEN.a2);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });
    expect(transport.requests).toEqual([]);
    expect(verdict.passed).toBe(true);
  });
});

describe('validate — reintento de un veredicto fuera de formato', () => {
  /** V2 responde con las salidas encoladas, en orden; el resto aprueba. */
  class TransporteConV2EnCola implements LlmTransport {
    readonly requests: LlmRequest<z.ZodType>[] = [];
    constructor(private readonly v2: unknown[]) {}

    async send<TSchema extends z.ZodType>(
      request: LlmRequest<TSchema>,
    ): Promise<LlmResponse<z.infer<TSchema>>> {
      this.requests.push(request as LlmRequest<z.ZodType>);
      const salida = request.system[0]!.text === V2_PREFIX ? this.v2.shift() : APRUEBA;
      return {
        parsedOutput: salida as z.infer<TSchema>,
        usage: {
          inputTokens: 1_000,
          outputTokens: 100,
          cacheCreationInputTokens: 0,
          cacheReadInputTokens: 0,
        },
        stopReason: 'end_turn',
        refusalCategory: null,
        model: request.model,
      };
    }
  }

  const pregunta = (id: string) => ({
    id,
    stage: 'data-model',
    question: '¿Los vecinos ven los daños de otros?',
    severity: 'deferrable',
    rationale: 'Se puede asumir privado y revisarlo después.',
    suggestedAnswers: [],
    fallbackAssumption: 'Se asume que solo el dueño y el administrador los ven.',
    answer: null,
    answeredBy: null,
    answeredAt: null,
  });
  const conTilde = {
    passed: true,
    findings: [],
    openQuestions: [pregunta('visibilidad-de-daños')],
  };
  const corregido = {
    passed: true,
    findings: [],
    openQuestions: [pregunta('visibilidad-de-danos')],
  };

  function construir(v2: unknown[]) {
    const transport = new TransporteConV2EnCola(v2);
    const router = new LlmRouter(transport, loadRouterConfig({}), new CostLedger(RUN_ID, 500_000));
    return { transport, execution: new LlmStageExecution(router) };
  }

  it('reintenta una vez con los errores y el valor recibido a la vista', async () => {
    const { transport, execution } = construir([conTilde, corregido]);
    const verdict = await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });

    expect(verdict.openQuestions.map((q) => q.id)).toEqual(['visibilidad-de-danos']);
    const llamadasV2 = transport.requests.filter((r) => r.system[0]!.text === V2_PREFIX);
    expect(llamadasV2).toHaveLength(2);
    expect(llamadasV2[1]!.userContent).toContain('## Corrección de tu respuesta anterior');
    expect(llamadasV2[1]!.userContent).toContain('(recibido: "visibilidad-de-daños")');
  });

  it('si el reintento también falla, el error sigue de largo', async () => {
    const { execution } = construir([conTilde, conTilde]);
    await expect(
      execution.validate({
        stage: 'data-model',
        state: estadoConDiscovery(),
        candidate: GOLDEN.a2,
      }),
    ).rejects.toThrow(AgentOutputParseError);
  });
});

describe('validate — en qué etapas corre V2', () => {
  it('no corre en el frontend: V1 sí, y la etapa no se detiene', async () => {
    const estado = stateWith({
      discovery: GOLDEN.a1[0].output,
      dataModel: GOLDEN.a2,
      apiSpec: GOLDEN.a3,
    });
    const { transport, execution } = build({ specialist: GOLDEN.a4 });
    const verdict = await execution.validate({
      stage: 'frontend-design',
      state: estado,
      candidate: GOLDEN.a4,
    });

    expect(transport.calledPrefixes).toEqual([V1_PREFIX]);
    expect(verdict.openQuestions).toEqual([]);
  });

  it('sí corre en el modelo de datos', async () => {
    const { transport, execution } = build({ specialist: GOLDEN.a2 });
    await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });
    expect(transport.calledPrefixes).toEqual([V1_PREFIX, V2_PREFIX]);
  });
});

describe('validate — lo que reciben V1 y V2', () => {
  it('el candidato va una sola vez: el resumen lleva solo lo aprobado', async () => {
    const { transport, execution } = build({ specialist: GOLDEN.a2 });
    await execution.validate({
      stage: 'data-model',
      state: estadoConDiscovery(),
      candidate: GOLDEN.a2,
    });

    for (const request of transport.requests) {
      expect(request.userContent).toContain('## Requisitos');
      expect(request.userContent).not.toContain('## Modelo de datos');
      expect(request.userContent).toContain('## Candidato');
    }
  });
});

describe('A6 — documentos armados con plantilla', () => {
  /** El especialista responde con las salidas encoladas, en orden; V1 y V2 aprueban. */
  class TransporteConSalidasEnCola implements LlmTransport {
    readonly requests: LlmRequest<z.ZodType>[] = [];
    constructor(private readonly salidas: unknown[]) {}

    async send<TSchema extends z.ZodType>(
      request: LlmRequest<TSchema>,
    ): Promise<LlmResponse<z.infer<TSchema>>> {
      this.requests.push(request as LlmRequest<z.ZodType>);
      const prefijo = request.system[0]!.text;
      const salida =
        prefijo === V1_PREFIX || prefijo === V2_PREFIX ? APRUEBA : this.salidas.shift();
      return {
        parsedOutput: salida as z.infer<TSchema>,
        usage: {
          inputTokens: 1_000,
          outputTokens: 100,
          cacheCreationInputTokens: 0,
          cacheReadInputTokens: 0,
        },
        stopReason: 'end_turn',
        refusalCategory: null,
        model: request.model,
      };
    }
  }

  function construir(salidas: unknown[]) {
    const transport = new TransporteConSalidasEnCola(salidas);
    const router = new LlmRouter(transport, loadRouterConfig({}), new CostLedger(RUN_ID, 500_000));
    return { transport, execution: new LlmStageExecution(router) };
  }

  it('el modelo redacta la narrativa y la etapa recibe los tres documentos', async () => {
    const { execution } = construir([GOLDEN.a6]);
    const result = await execution.runSpecialist({
      stage: 'final-review',
      state: fullState(),
      feedback,
    });

    const documentos = GeneratedDocuments.parse(result.value);
    expect(documentos.documents.map((d) => d.fileName).sort()).toEqual([
      'arquitectura.md',
      'design.md',
      'especificacion-producto.md',
    ]);
    expect(result.producedBy).toBe('A6_DOCWRITER');
  });

  it('una narrativa fuera de formato se corrige con un reintento propio', async () => {
    const sinPlan = { ...clone(GOLDEN.a6), implementationPlan: [] };
    const { transport, execution } = construir([sinPlan, GOLDEN.a6]);
    const result = await execution.runSpecialist({
      stage: 'final-review',
      state: fullState(),
      feedback,
    });

    expect(GeneratedDocuments.safeParse(result.value).success).toBe(true);
    expect(transport.requests).toHaveLength(2);
    expect(transport.requests[1]!.userContent).toContain('## Corrección de tu respuesta anterior');
  });

  it('en la etapa final no se llama a V1 ni a V2', async () => {
    const { transport, execution } = construir([GOLDEN.a6]);
    const { value } = await execution.runSpecialist({
      stage: 'final-review',
      state: fullState(),
      feedback,
    });
    const verdict = await execution.validate({
      stage: 'final-review',
      state: fullState(),
      candidate: value,
    });

    expect(verdict.passed).toBe(true);
    expect(transport.requests).toHaveLength(1);
  });
});

describe('A1 — vuelve a correr tras un rechazo en las etapas 2 o 3', () => {
  const rechazo = {
    ...feedback,
    attempt: 1,
    rejectionNotes: ['Falta la persona del supervisor'],
  };
  const enEtapa = (stage: 'target-users' | 'mvp-scope') => {
    const state = estadoConDiscovery();
    return { ...state, meta: { ...state.meta, currentStage: stage } };
  };

  it('recibe el discovery vigente y las notas', async () => {
    const { transport, execution } = buildDeterminista(GOLDEN.a1[0].output);
    await execution.runSpecialist({
      stage: 'target-users',
      state: enEtapa('target-users'),
      feedback: rechazo,
    });

    const contenido = transport.requests[0]!.userContent;
    expect(contenido).toContain('## Discovery vigente');
    expect(contenido).toContain('Ya se aprobaron el problema (`problem`)');
    expect(contenido).toContain('Falta la persona del supervisor');
  });

  it('repone lo aprobado aunque el modelo lo cambie', async () => {
    const cambiado = clone(GOLDEN.a1[0].output);
    cambiado.problem.statement = 'Un problema distinto que nadie aprobó.';
    cambiado.targetUsers.primaryPersonaId = cambiado.targetUsers.personas.at(-1)!.id;
    const { execution } = buildDeterminista(cambiado);

    const enUsuarios = await execution.runSpecialist({
      stage: 'target-users',
      state: enEtapa('target-users'),
      feedback: rechazo,
    });
    const valor = enUsuarios.value as typeof cambiado;
    expect(valor.problem).toEqual(GOLDEN.a1[0].output.problem);
    expect(valor.targetUsers).toEqual(cambiado.targetUsers);

    const enAlcance = await execution.runSpecialist({
      stage: 'mvp-scope',
      state: enEtapa('mvp-scope'),
      feedback: rechazo,
    });
    expect((enAlcance.value as typeof cambiado).targetUsers).toEqual(
      GOLDEN.a1[0].output.targetUsers,
    );
  });

  it('en la primera etapa no hay discovery vigente que respetar', async () => {
    const { transport, execution } = buildDeterminista(GOLDEN.a1[0].output);
    await execution.runSpecialist({ stage: 'problem-definition', state: stateWith(), feedback });
    expect(transport.requests[0]!.userContent).not.toContain('## Discovery vigente');
  });
});
