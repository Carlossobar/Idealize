import type { StageId } from '@idealize/schemas';
import { SECTION_OF_STAGE, STAGE_LABEL, STAGE_ORDER } from '../stages';

export type StageState = 'aprobada' | 'actual' | 'pendiente';

/**
 * Estado de cada una de las 8 etapas (ID-78). Una etapa está aprobada si su
 * sección ya es artefacto, y es la actual si la corrida espera en su gate.
 */
export function stageStates(
  approvedSections: readonly string[],
  currentStage: StageId | null,
): Record<StageId, StageState> {
  const aprobadas = new Set(approvedSections);
  return Object.fromEntries(
    STAGE_ORDER.map((stage) => [
      stage,
      stage === currentStage
        ? 'actual'
        : aprobadas.has(SECTION_OF_STAGE[stage]) || esAnterior(stage, currentStage)
          ? 'aprobada'
          : 'pendiente',
    ]),
  ) as Record<StageId, StageState>;
}

/** Las etapas antes del gate actual ya pasaron por el suyo. */
function esAnterior(stage: StageId, actual: StageId | null): boolean {
  return actual !== null && STAGE_ORDER.indexOf(stage) < STAGE_ORDER.indexOf(actual);
}

export function StageProgress({ states }: { states: Record<StageId, StageState> }) {
  const aprobadas = STAGE_ORDER.filter((s) => states[s] === 'aprobada').length;
  return (
    <nav aria-label="Avance de las etapas" className="avance">
      <p className="avance-resumen">
        {aprobadas} de {STAGE_ORDER.length} etapas aprobadas
      </p>
      <ol>
        {STAGE_ORDER.map((stage, indice) => (
          <li key={stage} className={`etapa etapa-${states[stage]}`} aria-current={states[stage] === 'actual' ? 'step' : undefined}>
            <span className="etapa-numero">{states[stage] === 'aprobada' ? '✓' : indice + 1}</span>
            <span className="etapa-nombre">{STAGE_LABEL[stage]}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
