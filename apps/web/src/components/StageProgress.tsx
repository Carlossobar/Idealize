import type { StageId } from '@idealize/schemas';
import { Check } from 'lucide-react';
import { SECTION_OF_STAGE, STAGE_LABEL, STAGE_ORDER, STAGE_SHORT } from '../stages';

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

/**
 * Stepper de las 8 etapas. Las aprobadas y la actual se pueden abrir; las
 * pendientes todavía no tienen nada que mostrar.
 */
export function StageProgress({
  states,
  selected = null,
  onSelect,
}: {
  states: Record<StageId, StageState>;
  selected?: StageId | null;
  onSelect?: (stage: StageId) => void;
}) {
  const aprobadas = STAGE_ORDER.filter((s) => states[s] === 'aprobada').length;
  return (
    <nav aria-label="Avance de las etapas" className="stepper">
      <p className="solo-lector">
        {aprobadas} de {STAGE_ORDER.length} etapas aprobadas
      </p>
      <ol>
        {STAGE_ORDER.map((stage, indice) => {
          const estado = states[stage];
          const abrible = onSelect !== undefined && estado !== 'pendiente';
          const contenido = (
            <>
              <span className="paso-num" aria-hidden="true">
                {estado === 'aprobada' ? <Check size={14} /> : String(indice + 1).padStart(2, '0')}
              </span>
              <span className="paso-nombre">{STAGE_SHORT[stage]}</span>
              {estado === 'aprobada' && <span className="solo-lector"> (aprobada)</span>}
            </>
          );
          return (
            <li
              key={stage}
              className={`paso paso-${estado}${stage === selected ? ' seleccionado' : ''}`}
              aria-current={estado === 'actual' ? 'step' : undefined}
            >
              {abrible ? (
                <button type="button" onClick={() => onSelect(stage)} aria-pressed={stage === selected} title={STAGE_LABEL[stage]}>
                  {contenido}
                </button>
              ) : (
                <span className="paso-cuerpo" title={STAGE_LABEL[stage]}>
                  {contenido}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
