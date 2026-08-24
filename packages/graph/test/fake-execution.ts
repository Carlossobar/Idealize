import type { StageId, ValidationVerdict } from '@idealize/schemas';
import type { SpecialistResult, StageExecution } from '../src/index.js';
import { specialistForStage } from '../src/index.js';

export interface ScriptedVerdict {
  passed?: boolean;
  findings?: ValidationVerdict['findings'];
  openQuestions?: ValidationVerdict['openQuestions'];
}

/**
 * Doble de `StageExecution`. Registra cada llamada y permite guionar el
 * veredicto por etapa, para ejercitar reintentos y bloqueos sin tocar la API.
 */
export class FakeExecution implements StageExecution {
  readonly specialistCalls: { stage: StageId; attempt: number }[] = [];
  readonly validateCalls: StageId[] = [];
  private readonly verdicts = new Map<StageId, ScriptedVerdict[]>();

  /** Encola un veredicto para la próxima validación de esa etapa. */
  scriptVerdict(stage: StageId, verdict: ScriptedVerdict): this {
    const queue = this.verdicts.get(stage) ?? [];
    queue.push(verdict);
    this.verdicts.set(stage, queue);
    return this;
  }

  async runSpecialist(input: {
    stage: StageId;
    feedback: { attempt: number };
  }): Promise<SpecialistResult> {
    this.specialistCalls.push({ stage: input.stage, attempt: input.feedback.attempt });
    return {
      value: { stage: input.stage, contenido: `salida de ${input.stage}` },
      producedBy: specialistForStage(input.stage),
    };
  }

  async validate(input: { stage: StageId }): Promise<ValidationVerdict> {
    this.validateCalls.push(input.stage);
    const scripted = this.verdicts.get(input.stage)?.shift();
    return {
      passed: scripted?.passed ?? true,
      findings: scripted?.findings ?? [],
      openQuestions: scripted?.openQuestions ?? [],
    };
  }
}

export const blockingQuestion = (stage: StageId, id = 'multi-organizacion') => ({
  id,
  stage,
  question: '¿Varias organizaciones comparten la misma base de datos?',
  severity: 'blocking' as const,
  rationale: 'Cambia la clave primaria de todas las entidades',
  suggestedAnswers: ['Una sola', 'Varias'],
  fallbackAssumption: null,
  answer: null,
  answeredBy: null,
  answeredAt: null,
});

export const finding = (id = 'endpoint-sin-entidad') => ({
  id,
  detectedBy: 'deterministic' as const,
  code: 'ENDPOINT_SIN_ENTIDAD',
  message: 'El endpoint toca una entidad que el modelo de datos no declara',
  severity: 'error' as const,
  refs: [{ kind: 'endpoint' as const, id: 'listar-turnos' }],
  suggestedFix: null,
});
