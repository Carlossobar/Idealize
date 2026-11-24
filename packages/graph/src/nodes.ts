import { interrupt } from '@langchain/langgraph';
import {
  type AgentFeedback,
  type StageId,
  type StageRecord,
  type StateEvent,
  nextStage,
  unresolvedBlockers,
} from '@idealize/schemas';
import type { GraphState, GraphUpdate } from './annotation.js';
import { toProjectState } from './annotation.js';
import { SECTION_FOR_STAGE, reusesApprovedSection, specialistForStage } from './stage-map.js';
import type { GateDecision, GateRequest, StageExecution } from './execution.js';

/** Ciclos especialista→validador antes de escalar la duda al usuario. */
export const MAX_VALIDATION_ATTEMPTS = 2;

function event(
  stage: StageId,
  actor: string,
  action: StateEvent['action'],
  detail: string,
  now: string,
): StateEvent {
  return { at: now, stage, actor, action, detail };
}

/**
 * Registro de una etapa, completo aunque el estado no lo traiga. Una corrida
 * guardada antes de que existiera una etapa (la 8, «Tests unitarios») no
 * tiene su registro, o lo tiene a medias: sin esto, reintentarla falla.
 */
function stageRecord(stages: GraphState['stages'], stage: StageId): StageRecord {
  return {
    id: stage,
    status: 'pending',
    attempts: 0,
    approval: null,
    rejectionNotes: [],
    updatedAt: null,
    // El tipo dice que siempre está completo; un checkpoint viejo dice otra cosa.
    ...(stages[stage] as Partial<StageRecord> | undefined),
  };
}

function patchStage(
  stages: GraphState['stages'],
  stage: StageId,
  patch: Partial<StageRecord>,
): GraphState['stages'] {
  return { ...stages, [stage]: { ...stageRecord(stages, stage), ...patch } };
}

export interface NodeDeps {
  execution: StageExecution;
  /** Inyectable para que los tests fijen la marca de tiempo. */
  now?: () => string;
}

/**
 * Ejecuta el especialista de la etapa actual. Si la sección ya fue producida
 * por ese mismo agente (el caso de A1, que cubre tres etapas de una), no vuelve
 * a llamarlo y deja pasar el candidato al validador, salvo que una persona haya
 * rechazado la etapa: entonces corre con sus notas.
 */
export function makeSpecialistNode({ execution, now = () => new Date().toISOString() }: NodeDeps) {
  return async (state: GraphState): Promise<GraphUpdate> => {
    const stage = state.meta.currentStage;
    const at = now();

    if (reusesApprovedSection(state, stage)) {
      const section = state[SECTION_FOR_STAGE[stage]];
      return {
        candidate: section!.value,
        stages: patchStage(state.stages, stage, { status: 'validating', updatedAt: at }),
        history: [
          event(
            stage,
            specialistForStage(stage),
            'stage-started',
            'La sección ya venía producida por este agente; se reutiliza sin volver a llamarlo.',
            at,
          ),
        ],
      };
    }

    const record = stageRecord(state.stages, stage);
    const feedback: AgentFeedback = {
      attempt: Math.min(record.attempts + 1, 3),
      findings: state.findings,
      answeredQuestions: state.openQuestions.filter(
        (question) => question.stage === stage && question.answer !== null,
      ),
      rejectionNotes: record.rejectionNotes,
    };

    const result = await execution.runSpecialist({
      stage,
      state: toProjectState(state),
      feedback,
    });

    return {
      candidate: result.value,
      stages: patchStage(state.stages, stage, {
        status: 'validating',
        attempts: record.attempts + 1,
        updatedAt: at,
      }),
      history: [
        event(stage, result.producedBy, 'agent-output', `Intento ${feedback.attempt}.`, at),
      ],
    };
  };
}

/** Corre V1 y V2 sobre el candidato y decide si la etapa puede llegar al gate. */
export function makeValidateNode({ execution, now = () => new Date().toISOString() }: NodeDeps) {
  return async (state: GraphState): Promise<GraphUpdate> => {
    const stage = state.meta.currentStage;
    const at = now();

    // La sección reutilizada ya pasó por los validadores en la etapa que la
    // produjo y una persona la aprobó: validarla otra vez es pagar dos veces
    // por el mismo veredicto. Es el caso de A1 en sus etapas 2 y 3.
    if (reusesApprovedSection(state, stage)) {
      return {
        findings: [],
        stages: patchStage(state.stages, stage, { status: 'awaiting-approval', updatedAt: at }),
        history: [
          event(
            stage,
            'graph',
            'validation-passed',
            'Validada en la etapa que la produjo; no se vuelve a validar.',
            at,
          ),
        ],
      };
    }

    const verdict = await execution.validate({
      stage,
      state: toProjectState(state),
      candidate: state.candidate,
    });

    const merged = mergeById(state.openQuestions, verdict.openQuestions);
    const blockers = merged.filter(
      (question) => question.severity === 'blocking' && question.answer === null,
    );

    if (blockers.length > 0) {
      return {
        findings: verdict.findings,
        openQuestions: verdict.openQuestions,
        stages: patchStage(state.stages, stage, { status: 'blocked', updatedAt: at }),
        history: [
          event(
            stage,
            'V2_BLOCKING',
            'blocked',
            `${blockers.length} pregunta(s) bloqueante(s) sin responder.`,
            at,
          ),
        ],
      };
    }

    const attempts = stageRecord(state.stages, stage).attempts;
    const canRetry = !verdict.passed && attempts < MAX_VALIDATION_ATTEMPTS;

    return {
      findings: verdict.findings,
      openQuestions: verdict.openQuestions,
      stages: patchStage(state.stages, stage, {
        status: canRetry ? 'running' : 'awaiting-approval',
        updatedAt: at,
      }),
      history: [
        event(
          stage,
          'V1_CONSISTENCY',
          verdict.passed ? 'validation-passed' : 'validation-failed',
          verdict.passed
            ? 'Sin contradicciones.'
            : `${verdict.findings.length} hallazgo(s); ${canRetry ? 'se reintenta' : 'se escala al humano'}.`,
          at,
        ),
      ],
    };
  };
}

function mergeById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const byId = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}

/**
 * Gate humano. Es el único punto donde el grafo se detiene: `interrupt()`
 * persiste el estado en el checkpointer y devuelve el control. La corrida se
 * reanuda con `new Command({ resume: decision })`, incluso si el proceso murió
 * en el intervalo.
 */
export function makeGateNode({
  now = () => new Date().toISOString(),
}: Omit<NodeDeps, 'execution'>) {
  return async (state: GraphState): Promise<GraphUpdate> => {
    const stage = state.meta.currentStage;
    const projectState = toProjectState(state);
    const blockers = unresolvedBlockers(projectState);

    if (blockers.length > 0) {
      const request: GateRequest = { type: 'answer-blockers', stage, questions: blockers };
      const decision = interrupt<GateRequest, GateDecision>(request);
      const at = now();

      if (decision.type !== 'answers') {
        throw new Error(
          `Hay ${blockers.length} pregunta(s) bloqueante(s): solo se aceptan respuestas, no "${decision.type}".`,
        );
      }

      const answered = blockers.map((question) => {
        const answer = decision.answers[question.id];
        return answer === undefined
          ? question
          : { ...question, answer, answeredBy: decision.by, answeredAt: at };
      });

      return {
        openQuestions: answered,
        // Vuelve a correr el especialista con las respuestas ya en el estado.
        stages: patchStage(state.stages, stage, { status: 'running', updatedAt: at }),
        history: [
          event(
            stage,
            decision.by,
            'human-edit',
            `Respondió ${answered.length} bloqueante(s).`,
            at,
          ),
        ],
      };
    }

    const request: GateRequest = {
      type: 'approve-stage',
      stage,
      candidate: state.candidate,
      warnings: state.findings,
    };
    const decision = interrupt<GateRequest, GateDecision>(request);
    const at = now();

    if (decision.type === 'reject') {
      return {
        stages: patchStage(state.stages, stage, {
          status: 'rejected',
          rejectionNotes: [...stageRecord(state.stages, stage).rejectionNotes, ...decision.notes],
          updatedAt: at,
        }),
        history: [event(stage, decision.by, 'human-rejected', decision.notes.join(' | '), at)],
      };
    }

    if (decision.type !== 'approve') {
      throw new Error(`No hay bloqueantes pendientes: no se esperaban respuestas en esta etapa.`);
    }

    const editedByHuman = decision.edited !== undefined;
    const value = editedByHuman ? decision.edited : state.candidate;

    return {
      [SECTION_FOR_STAGE[stage]]: {
        value,
        provenance: {
          producedBy: specialistForStage(stage),
          runId: state.meta.runId,
          at,
          editedByHuman,
          editedBy: editedByHuman ? decision.by : null,
        },
      },
      stages: patchStage(state.stages, stage, {
        status: 'approved',
        approval: { approvedBy: decision.by, approvedAt: at, comment: decision.comment ?? null },
        updatedAt: at,
      }),
      history: [
        event(
          stage,
          decision.by,
          'human-approved',
          editedByHuman ? 'Aprobada con edición manual.' : 'Aprobada sin cambios.',
          at,
        ),
      ],
    } as GraphUpdate;
  };
}

/** Mueve la corrida a la etapa siguiente. */
export function makeAdvanceNode({
  now = () => new Date().toISOString(),
}: Omit<NodeDeps, 'execution'>) {
  return async (state: GraphState): Promise<GraphUpdate> => {
    const current = state.meta.currentStage;
    const at = now();
    const next = nextStage(current);

    if (next === null) {
      return {
        candidate: null,
        history: [event(current, 'graph', 'documents-generated', 'Última etapa aprobada.', at)],
      };
    }

    return {
      meta: { ...state.meta, currentStage: next },
      candidate: null,
      // Los hallazgos son por etapa: no arrastrar los de la anterior.
      findings: [],
      stages: patchStage(state.stages, next, { status: 'running', updatedAt: at }),
      history: [event(next, 'graph', 'stage-started', `Avanza desde ${current}.`, at)],
    };
  };
}
