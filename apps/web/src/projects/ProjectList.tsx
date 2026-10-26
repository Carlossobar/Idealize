import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ProjectSummary, RunSummary, StageId } from '@idealize/schemas';
import { ApiError, api } from '../api/client';
import { SECTION_OF_STAGE, STAGE_ORDER } from '../stages';

/** Dónde está un proyecto, en las palabras que usa la interfaz. */
export type ProjectStatus = 'revision' | 'trabajando' | 'lista' | 'fallida' | 'sin-corrida';

export interface ProjectOverview {
  project: ProjectSummary;
  status: ProjectStatus;
  lastRun: RunSummary | null;
  /** Etapa cuyo gate espera a una persona, si la última corrida está detenida. */
  pendingStage: StageId | null;
  /** Etapas aprobadas, de 0 a 8. */
  approvedStages: number;
}

interface ProjectListState {
  items: ProjectOverview[] | null;
  error: string | null;
  reload(): Promise<void>;
}

const ProjectListContext = createContext<ProjectListState | null>(null);

function statusOf(run: RunSummary | null): ProjectStatus {
  if (run === null) return 'sin-corrida';
  if (run.status === 'waiting') return 'revision';
  if (run.status === 'completed') return 'lista';
  if (run.status === 'failed') return 'fallida';
  return 'trabajando';
}

/**
 * Resumen de cada proyecto para la barra lateral y la lista. La API entrega
 * los proyectos sin su avance, así que se completa con la última corrida y los
 * artefactos aprobados de cada uno; si uno de esos pedidos falla, el proyecto
 * igual aparece, solo que sin avance.
 */
async function overview(project: ProjectSummary): Promise<ProjectOverview> {
  const [runs, artifacts] = await Promise.allSettled([api.runs(project.id), api.artifacts(project.id)]);
  const lastRun = runs.status === 'fulfilled' ? (runs.value.runs[0] ?? null) : null;
  const sections = new Set<string>(artifacts.status === 'fulfilled' ? artifacts.value.artifacts.map((a) => a.section) : []);
  let pendingStage: StageId | null = null;
  if (lastRun?.status === 'waiting') {
    pendingStage = await api
      .run(project.id, lastRun.id)
      .then((r) => r.pending?.stage ?? null)
      .catch(() => null);
  }
  const approvedStages =
    lastRun?.status === 'completed'
      ? STAGE_ORDER.length
      : STAGE_ORDER.filter(
          (stage, i) =>
            sections.has(SECTION_OF_STAGE[stage]) || (pendingStage !== null && i < STAGE_ORDER.indexOf(pendingStage)),
        ).length;
  return { project, status: statusOf(lastRun), lastRun, pendingStage, approvedStages };
}

export function ProjectListProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ProjectOverview[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const { projects } = await api.projects();
      setItems(await Promise.all(projects.map(overview)));
      setError(null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudieron cargar los proyectos.');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return <ProjectListContext.Provider value={{ items, error, reload }}>{children}</ProjectListContext.Provider>;
}

export function useProjectList(): ProjectListState {
  const estado = useContext(ProjectListContext);
  if (estado === null) throw new Error('useProjectList fuera de ProjectListProvider');
  return estado;
}
