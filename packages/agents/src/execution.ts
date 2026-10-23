import type {
  AgentFeedback as AgentFeedbackType,
  ConsistencyFinding,
  OpenQuestion,
  ProjectState,
  StageId,
  ValidationVerdict,
} from '@idealize/schemas';
import { AgentFeedback, ValidationVerdict as ValidationVerdictSchema } from '@idealize/schemas';
import type { z } from 'zod';
import { AgentOutputParseError, describeIssues, type LlmRouter } from '@idealize/llm';
import { MAX_VALIDATION_ATTEMPTS } from '@idealize/graph';
import type { SpecialistResult, StageExecution } from '@idealize/graph';
import { specialistForStage } from './registry.js';
import { hasBlockingError, projectGraph, runDeterministicRules } from './validators/rules.js';
import { mergeVerdicts, v1Consistency } from './validators/v1-consistency.js';
import { newQuestions, v2BlockingGate } from './validators/v2-blocking.js';
import type { Validator } from './validators/validator.js';

/** Feedback neutro, para reconstruir la entrada de un agente sin reintento en curso. */
const SIN_FEEDBACK: AgentFeedbackType = AgentFeedback.parse({});

function finding(code: string, index: number, message: string): ConsistencyFinding {
  return {
    id: `${code.toLowerCase()}-${index + 1}`,
    detectedBy: 'deterministic',
    code,
    message,
    severity: 'error',
    refs: [{ kind: 'requirement', id: 'postcheck' }],
    suggestedFix: null,
  };
}

/**
 * Un mismo problema visto por el postcheck del especialista y por una regla es
 * uno solo. Se compara por mensaje porque el postcheck de A2 reutiliza las
 * reglas de V1 con el código genérico POSTCHECK; como las reglas van primero,
 * sobrevive la versión con código y referencias.
 */
function dedupe(findings: readonly ConsistencyFinding[]): ConsistencyFinding[] {
  const vistos = new Set<string>();
  return findings.filter((hallazgo) => {
    const clave = hallazgo.message;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
}

/**
 * Un hallazgo que ya estaba en las secciones aprobadas no es culpa del
 * candidato y el especialista no lo puede corregir: A6 no toca las pantallas.
 * Baja a aviso, se ve en el gate y no fuerza un reintento. En la corrida de
 * punta a punta un hallazgo de pantallas contra API hizo reintentar a A5 y a
 * A6 sin resultado, por el 27 % del costo (ID-203).
 */
function heredadosComoAviso(
  findings: ConsistencyFinding[],
  stage: StageId,
  state: ProjectState,
): ConsistencyFinding[] {
  const previos = new Set(
    runDeterministicRules(projectGraph(stage, state, null)).map((finding) => finding.message),
  );
  return findings.map((finding) =>
    previos.has(finding.message) ? { ...finding, severity: 'warning' } : finding,
  );
}

export interface ExecutionOptions {
  /**
   * Corre el residuo semántico de V1 y la clasificación de huecos de V2.
   *
   * Apagarlo deja solo las reglas deterministas, que es lo que quieren los
   * tests unitarios y las corridas de depuración: sin llave de API y sin gasto.
   */
  semanticValidation?: boolean;
}

/**
 * Implementación LLM del puerto que consume el grafo.
 *
 * `runSpecialist` rutea la etapa a su especialista, arma la entrada desde el
 * estado ya aprobado y delega en el LlmRouter, que aplica el prompt caching y
 * anota el costo.
 *
 * `validate` encadena cuatro capas cada vez más caras, y corta en la primera
 * que encuentre un error:
 *
 *   1. el schema del contrato,
 *   2. el postcheck del especialista (invariantes dentro de la etapa),
 *   3. las reglas deterministas de V1 (referencias entre etapas),
 *   4. V1 semántico y luego V2, que son las únicas que gastan tokens.
 *
 * El corte importa: si una referencia quedó colgante, el especialista va a
 * reintentar de todos modos, y pagarle a un modelo para que confirme lo que el
 * código ya sabe es tirar presupuesto.
 */
export class LlmStageExecution implements StageExecution {
  private readonly semanticValidation: boolean;

  constructor(
    private readonly router: LlmRouter,
    options: ExecutionOptions = {},
  ) {
    this.semanticValidation = options.semanticValidation ?? true;
  }

  async runSpecialist(input: {
    stage: StageId;
    state: ProjectState;
    feedback: AgentFeedbackType;
  }): Promise<SpecialistResult> {
    const specialist = specialistForStage(input.stage);
    const agentInput = specialist.buildInput(input.state, input.feedback);

    try {
      const { data } = await this.router.invoke({
        agentId: specialist.contract.id,
        stablePrefix: specialist.stablePrefix,
        userContent: specialist.renderUserContent(agentInput as never),
        outputSchema: specialist.contract.output,
        attempt: input.feedback.attempt,
      });
      return { value: data, producedBy: specialist.contract.id };
    } catch (error) {
      // JSON que no cumple el contrato: pasa como candidato y `validate` lo
      // convierte en hallazgos SCHEMA, con lo que el grafo reintenta con
      // feedback como con cualquier otro error. Solo si queda un reintento:
      // el gate guarda el candidato tal cual, y un dato fuera de contrato no
      // puede llegar a aprobarse. Sin JSON no hay nada que corregir.
      const quedaReintento = input.feedback.attempt < MAX_VALIDATION_ATTEMPTS;
      if (error instanceof AgentOutputParseError && error.output !== null && quedaReintento) {
        return { value: error.output, producedBy: specialist.contract.id };
      }
      throw error;
    }
  }

  async validate(input: {
    stage: StageId;
    state: ProjectState;
    candidate: unknown;
  }): Promise<ValidationVerdict> {
    const specialist = specialistForStage(input.stage);

    const parsed = specialist.contract.output.safeParse(input.candidate);
    if (!parsed.success) {
      return ValidationVerdictSchema.parse({
        passed: false,
        // Con el valor recibido, el especialista sabe exactamente qué corregir.
        findings: describeIssues(parsed.error.issues, input.candidate).map((issue, index) =>
          finding(
            'SCHEMA',
            index,
            `${issue.path}: ${issue.message}` +
              (issue.received === null ? '' : ` (recibido: ${issue.received})`),
          ),
        ),
        openQuestions: [],
      });
    }

    const agentInput = specialist.buildInput(input.state, SIN_FEEDBACK);
    const postcheck = specialist
      .postcheck(parsed.data as never, agentInput as never)
      .map((mensaje, index) => finding('POSTCHECK', index, mensaje));

    const graph = projectGraph(input.stage, input.state, parsed.data);
    const deterministic = dedupe([
      ...heredadosComoAviso(runDeterministicRules(graph), input.stage, input.state),
      ...postcheck,
    ]);

    // Corte barato: con una referencia rota, el especialista reintenta igual.
    if (hasBlockingError(deterministic) || !this.semanticValidation) {
      return mergeVerdicts(deterministic, null);
    }

    const consistency = await this.runValidator(v1Consistency, {
      stage: input.stage,
      state: input.state,
      candidate: parsed.data,
      deterministicFindings: deterministic,
    });
    const merged = mergeVerdicts(deterministic, consistency);
    if (!merged.passed) return merged;

    const blocking = await this.runValidator(v2BlockingGate, {
      stage: input.stage,
      state: input.state,
      candidate: parsed.data,
      deterministicFindings: deterministic,
    });

    const preguntas = newQuestions(blocking.openQuestions, input.state.openQuestions, input.stage);
    return ValidationVerdictSchema.parse({
      passed: merged.passed && !hayBloqueantes(preguntas),
      findings: merged.findings,
      openQuestions: preguntas,
    });
  }

  /** Invoca un validador LLM y devuelve su veredicto ya parseado. */
  private async runValidator(
    validator: Validator<z.ZodType>,
    args: {
      stage: StageId;
      state: ProjectState;
      candidate: unknown;
      deterministicFindings: ConsistencyFinding[];
    },
  ): Promise<ValidationVerdict> {
    const userContent = validator.renderUserContent(validator.buildInput(args));
    const invoke = (content: string, attempt: number) =>
      this.router.invoke({
        agentId: validator.contract.id,
        stablePrefix: validator.stablePrefix,
        userContent: content,
        outputSchema: validator.contract.output,
        attempt,
      });

    try {
      const { data } = await invoke(userContent, 1);
      return ValidationVerdictSchema.parse(data);
    } catch (error) {
      // Un veredicto fuera de formato (un id con tilde) no puede tumbar la
      // etapa: el validador tiene un reintento con los errores a la vista,
      // como el especialista lo tiene a través del grafo.
      if (!(error instanceof AgentOutputParseError) || error.output === null) throw error;
      const issues = describeIssues(error.issues as z.core.$ZodIssue[], error.output);
      const { data } = await invoke(`${userContent}${correccionDeFormato(issues)}`, 2);
      return ValidationVerdictSchema.parse(data);
    }
  }
}

/** Instrucción para reintentar una salida que no cumplió el schema. */
function correccionDeFormato(issues: ReturnType<typeof describeIssues>): string {
  const lineas = issues.map(
    (issue) =>
      `- ${issue.path}: ${issue.message}` +
      (issue.received === null ? '' : ` (recibido: ${issue.received})`),
  );
  return [
    '',
    '',
    '## Corrección de tu respuesta anterior',
    '',
    'Tu respuesta anterior no cumplió el formato. Corrige estos campos y devuelve el objeto completo:',
    '',
    ...lineas,
  ].join('\n');
}

/** Una pregunta bloqueante sin responder detiene la etapa. */
function hayBloqueantes(questions: readonly OpenQuestion[]): boolean {
  return questions.some((question) => question.severity === 'blocking' && question.answer === null);
}
