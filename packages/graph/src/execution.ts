import type { AgentFeedback, ProjectState, StageId, ValidationVerdict } from '@idealize/schemas';

/** Salida del especialista de una etapa, aún sin incorporar al estado. */
export interface SpecialistResult {
  /** Contenido de la sección, ya validado contra el schema del contrato. */
  value: unknown;
  /** Id del agente que la produjo, para la procedencia. */
  producedBy: string;
}

/**
 * Puerto que el grafo usa para hablar con los agentes.
 *
 * El grafo no sabe de prompts ni de la API de Anthropic: las implementaciones
 * LLM de cada especialista llegan en ID-13 a ID-18, y los validadores en ID-19
 * y ID-20. Esta costura es también lo que permite probar el ciclo completo de
 * interrupción y reanudación sin llave de API ni gasto de presupuesto.
 */
export interface StageExecution {
  runSpecialist(input: {
    stage: StageId;
    state: ProjectState;
    feedback: AgentFeedback;
  }): Promise<SpecialistResult>;

  validate(input: {
    stage: StageId;
    state: ProjectState;
    candidate: unknown;
  }): Promise<ValidationVerdict>;
}

/** Petición que el grafo emite al detenerse en un gate humano. */
export type GateRequest =
  | {
      type: 'answer-blockers';
      stage: StageId;
      /** Preguntas bloqueantes sin responder que impiden avanzar. */
      questions: ValidationVerdict['openQuestions'];
    }
  | {
      type: 'approve-stage';
      stage: StageId;
      /** Contenido propuesto para la etapa, para que el humano lo revise. */
      candidate: unknown;
      /** Advertencias que no bloquean pero conviene mirar antes de aprobar. */
      warnings: ValidationVerdict['findings'];
    };

/** Respuesta con la que se reanuda la corrida. */
export type GateDecision =
  | {
      type: 'answers';
      by: string;
      /** Respuesta por id de pregunta. */
      answers: Record<string, string>;
    }
  | {
      type: 'approve';
      by: string;
      comment?: string;
      /** Edición manual del contenido. */ edited?: unknown;
    }
  | { type: 'reject'; by: string; notes: string[] };
