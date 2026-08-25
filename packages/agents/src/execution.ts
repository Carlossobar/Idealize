import type {
  AgentFeedback as AgentFeedbackType,
  ConsistencyFinding,
  ProjectState,
  StageId,
  ValidationVerdict,
} from '@idealize/schemas';
import { AgentFeedback } from '@idealize/schemas';
import type { LlmRouter } from '@idealize/llm';
import type { SpecialistResult, StageExecution } from '@idealize/graph';
import { specialistForStage } from './registry.js';

/** Feedback neutro, para reconstruir la entrada de un agente sin reintento en curso. */
const SIN_FEEDBACK: AgentFeedbackType = AgentFeedback.parse({});

function finding(index: number, message: string): ConsistencyFinding {
  return {
    id: `postcheck-${index + 1}`,
    detectedBy: 'deterministic',
    // ID-19 introduce códigos por regla; por ahora el código dice de dónde salió.
    code: 'POSTCHECK',
    message,
    severity: 'error',
    refs: [{ kind: 'requirement', id: 'postcheck' }],
    suggestedFix: null,
  };
}

/**
 * Implementación LLM del puerto que consume el grafo.
 *
 * `runSpecialist` rutea la etapa a su especialista, arma la entrada desde el
 * estado ya aprobado y delega en el LlmRouter, que aplica el prompt caching y
 * anota el costo. La salida ya viene validada contra el schema del contrato:
 * el router usa structured outputs y parsea antes de devolver.
 *
 * `validate` es la **mitad determinista** de V1: recorre las referencias
 * cruzadas entre etapas. El residuo semántico (contradicciones que solo se ven
 * leyendo) llega en ID-19, y la clasificación de preguntas bloqueantes en
 * ID-20. Hasta entonces nunca produce `openQuestions`, así que el grafo no se
 * va a detener pidiendo respuestas.
 */
export class LlmStageExecution implements StageExecution {
  constructor(private readonly router: LlmRouter) {}

  async runSpecialist(input: {
    stage: StageId;
    state: ProjectState;
    feedback: AgentFeedbackType;
  }): Promise<SpecialistResult> {
    const specialist = specialistForStage(input.stage);
    const agentInput = specialist.buildInput(input.state, input.feedback);

    const { data } = await this.router.invoke({
      agentId: specialist.contract.id,
      stablePrefix: specialist.stablePrefix,
      userContent: specialist.renderUserContent(agentInput as never),
      outputSchema: specialist.contract.output,
      attempt: input.feedback.attempt,
    });

    return { value: data, producedBy: specialist.contract.id };
  }

  async validate(input: {
    stage: StageId;
    state: ProjectState;
    candidate: unknown;
  }): Promise<ValidationVerdict> {
    const specialist = specialistForStage(input.stage);

    const parsed = specialist.contract.output.safeParse(input.candidate);
    if (!parsed.success) {
      return {
        passed: false,
        findings: parsed.error.issues.map((issue, index) =>
          finding(index, `${issue.path.join('.') || '(raíz)'}: ${issue.message}`),
        ),
        openQuestions: [],
      };
    }

    const agentInput = specialist.buildInput(input.state, SIN_FEEDBACK);
    const problemas = specialist.postcheck(parsed.data as never, agentInput as never);

    return {
      passed: problemas.length === 0,
      findings: problemas.map((mensaje, index) => finding(index, mensaje)),
      openQuestions: [],
    };
  }
}
