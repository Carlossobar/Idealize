import type { Pool } from '@idealize/db';
import { saveApprovedArtifact } from '@idealize/db';
import { SECTION_FOR_STAGE } from '@idealize/graph';
import {
  ProjectState,
  STAGE_ORDER,
  type ArtifactSection,
  type ProjectArtifact,
  type StageId,
} from '@idealize/schemas';

/**
 * Carga en el estado inicial de una corrida nueva las secciones que el
 * proyecto ya tiene aprobadas, y la hace partir en la primera etapa sin
 * aprobar. Así una corrida nueva no vuelve a pagar ni a pedir revisión de lo
 * que una persona ya aprobó.
 *
 * Solo toma el tramo continuo desde la primera etapa: una sección aprobada
 * después de un hueco depende de una anterior que ya no existe, y se rehace.
 * Si todas las etapas están aprobadas, la especificación está terminada y una
 * corrida nueva es para rehacerla entera: se parte de cero.
 *
 * Si lo guardado ya no cumple el schema actual (un artefacto de una versión
 * anterior), se parte de cero antes que arrastrar un estado inválido.
 */
export function seedApprovedSections(
  inicial: ProjectState,
  artefactos: ProjectArtifact[],
): ProjectState {
  const porSeccion = new Map(artefactos.map((a) => [a.section, a]));
  const aprobadas = STAGE_ORDER.findIndex((stage) => !porSeccion.has(SECTION_FOR_STAGE[stage]));
  if (aprobadas <= 0) return inicial;

  // Sin tipar las secciones: el contenido de la base es `unknown` hasta el
  // `safeParse` del final, que es quien lo valida.
  const sembrado = structuredClone(inicial) as Omit<ProjectState, ArtifactSection> &
    Record<ArtifactSection, unknown>;
  for (const stage of STAGE_ORDER.slice(0, aprobadas)) {
    const artefacto = porSeccion.get(SECTION_FOR_STAGE[stage])!;
    sembrado.stages[stage] = {
      ...sembrado.stages[stage]!,
      status: 'approved',
      approval: { approvedBy: artefacto.approvedBy, approvedAt: artefacto.approvedAt, comment: null },
      updatedAt: artefacto.approvedAt,
    };
    sembrado[SECTION_FOR_STAGE[stage]] = {
      value: artefacto.content,
      provenance: {
        producedBy: artefacto.producedBy,
        runId: artefacto.runId,
        at: artefacto.approvedAt,
        editedByHuman: artefacto.editedByHuman,
        editedBy: artefacto.editedBy,
      },
    };
  }
  sembrado.meta = { ...sembrado.meta, currentStage: STAGE_ORDER[aprobadas]! };

  const valido = ProjectState.safeParse(sembrado);
  return valido.success ? valido.data : inicial;
}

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
    unitTests: [],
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
    if (contenido == null || stages.length === 0) continue;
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
