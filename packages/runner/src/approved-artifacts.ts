import type { Pool } from '@idealize/db';
import { saveApprovedArtifact } from '@idealize/db';
import { SECTION_FOR_STAGE } from '@idealize/graph';
import {
  STAGE_ORDER,
  type ArtifactSection,
  type ProjectState,
  type StageId,
} from '@idealize/schemas';

/**
 * Etapas que tiene que aprobar una persona para que cada sección cuente como
 * aprobada. Casi todas son una; `discovery` son tres, porque A1 produce de una
 * vez el problema, los usuarios y el alcance, y cada uno tiene su gate.
 */
export const STAGES_FOR_SECTION: Record<ArtifactSection, StageId[]> = STAGE_ORDER.reduce(
  (acumulado, stage) => {
    acumulado[SECTION_FOR_STAGE[stage]].push(stage);
    return acumulado;
  },
  {
    discovery: [],
    dataModel: [],
    apiSpec: [],
    uxSpec: [],
    architecture: [],
    documents: [],
  } as Record<ArtifactSection, StageId[]>,
);

type ConSecciones = Pick<ProjectState, 'meta' | 'stages' | ArtifactSection>;

/**
 * Guarda como artefacto cada sección con todas sus etapas aprobadas (ID-95).
 *
 * Mira el estado completo y no solo la última etapa porque el worker puede
 * caerse entre que el grafo aprueba y que esto se escribe: la próxima vez que
 * procese la corrida, la sección sigue aprobada y se guarda igual. Guardar dos
 * veces el mismo contenido no hace nada (`saveApprovedArtifact` es idempotente).
 *
 * Devuelve las secciones que cambiaron en esta pasada.
 */
export async function persistApprovedSections(
  pool: Pool,
  state: ConSecciones,
): Promise<ArtifactSection[]> {
  const guardadas: ArtifactSection[] = [];

  for (const [section, stages] of Object.entries(STAGES_FOR_SECTION) as [
    ArtifactSection,
    StageId[],
  ][]) {
    const contenido = state[section];
    if (contenido === null || stages.length === 0) continue;
    if (!stages.every((stage) => state.stages[stage]?.status === 'approved')) continue;

    // La aprobación que cuenta es la de la última etapa: hasta ahí, una
    // persona todavía podía devolver la sección con cambios.
    const aprobacion = state.stages[stages[stages.length - 1]!]!.approval;
    if (aprobacion === null) continue;

    const { changed } = await saveApprovedArtifact(pool, {
      projectId: state.meta.projectId,
      section,
      content: contenido.value,
      producedBy: contenido.provenance.producedBy,
      runId: contenido.provenance.runId,
      approvedBy: aprobacion.approvedBy,
      approvedAt: aprobacion.approvedAt,
      editedByHuman: contenido.provenance.editedByHuman,
      editedBy: contenido.provenance.editedBy,
    });
    if (changed) guardadas.push(section);
  }

  return guardadas;
}
