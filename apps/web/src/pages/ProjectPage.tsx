import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import type { ProjectArtifact, RunSummary } from '@idealize/schemas';
import { ApiError, api, type ProjectWithRole, type RunDetail } from '../api/client';
import { DocumentsPanel } from '../components/DocumentsPanel';
import { MembersPanel } from '../components/MembersPanel';
import { StageProgress, stageStates } from '../components/StageProgress';
import { ApprovalGate, BlockersPanel } from '../components/StageGate';
import { STAGE_LABEL } from '../stages';

/** Cada cuánto se pregunta por una corrida que el worker está procesando (ID-75). */
export const POLL_MS = 1500;

const ACTIVA = new Set(['queued', 'running', 'waiting']);

export function ProjectPage() {
  const { proyectoId = '' } = useParams();
  const erroresDocumentos =
    (useLocation().state as { erroresDocumentos?: string[] } | null)?.erroresDocumentos ?? [];
  const [proyecto, setProyecto] = useState<ProjectWithRole | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [artefactos, setArtefactos] = useState<ProjectArtifact[]>([]);
  const [corridas, setCorridas] = useState<RunSummary[] | null>(null);

  const recargar = useCallback(async () => {
    const [a, c] = await Promise.all([api.artifacts(proyectoId), api.runs(proyectoId)]);
    setArtefactos(a.artifacts);
    setCorridas(c.runs);
  }, [proyectoId]);

  useEffect(() => {
    api
      .project(proyectoId)
      .then((p) => {
        setProyecto(p);
        return recargar();
      })
      .catch((cause: unknown) =>
        setError(
          cause instanceof ApiError
            ? { status: cause.status, message: cause.message }
            : { status: 0, message: 'No se pudo cargar el proyecto.' },
        ),
      );
  }, [proyectoId, recargar]);

  if (error) {
    // 404 es tanto "no existe" como "no participas": la API no distingue a
    // propósito, y la interfaz tampoco.
    return (
      <section className="estado-vacio">
        <h1>{error.status === 404 ? 'Este proyecto no existe o no tienes acceso' : 'No se pudo cargar'}</h1>
        <p>{error.status === 404 ? 'Pídele a su dueño que te invite.' : error.message}</p>
        <Link to="/">Volver a mis proyectos</Link>
      </section>
    );
  }
  if (proyecto === null || corridas === null) return <p className="cargando">Cargando proyecto…</p>;

  const activa = corridas.find((c) => ACTIVA.has(c.status)) ?? null;
  const ultima = corridas[0] ?? null;
  const puedeEditar = proyecto.role !== 'viewer';

  return (
    <div className="proyecto">
      <header className="titulo-seccion">
        <div>
          <Link to="/" className="miga">
            ← Mis proyectos
          </Link>
          <h1>{proyecto.title}</h1>
          <p className="idea">{proyecto.rawIdea}</p>
        </div>
      </header>

      <div className="columnas">
        <div className="columna-principal">
          {activa ? (
            <RunPanel projectId={proyectoId} runId={activa.id} canEdit={puedeEditar} artefactos={artefactos} onChange={recargar} />
          ) : (
            <section className="tarjeta panel">
              <StageProgress states={stageStates(artefactos.map((a) => a.section), null)} />
              {ultima?.status === 'failed' && (
                <p className="aviso aviso-error">La última corrida falló. Puedes lanzar una nueva.</p>
              )}
              {ultima?.status === 'completed' && <p className="aviso aviso-ok">La última corrida terminó todas las etapas.</p>}
              {puedeEditar ? (
                <StartRunButton projectId={proyectoId} hayArtefactos={artefactos.length > 0} onStarted={recargar} />
              ) : (
                <p className="bajada">Tu rol es de lectura: un editor tiene que lanzar la corrida.</p>
              )}
            </section>
          )}
          <ArtifactsPanel artefactos={artefactos} />
        </div>
        <aside className="columna-lateral">
          {erroresDocumentos.length > 0 && (
            <div role="alert" className="aviso aviso-error">
              Algunos documentos no se subieron:
              <ul>
                {erroresDocumentos.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}
          <DocumentsPanel projectId={proyectoId} canEdit={puedeEditar} />
          <MembersPanel projectId={proyectoId} myRole={proyecto.role} ownerId={proyecto.ownerId} />
        </aside>
      </div>
    </div>
  );
}

function StartRunButton({ projectId, hayArtefactos, onStarted }: { projectId: string; hayArtefactos: boolean; onStarted(): Promise<void> }) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lanzar = async () => {
    setEnviando(true);
    setError(null);
    try {
      await api.startRun(projectId);
      await onStarted();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo lanzar la corrida.');
      setEnviando(false);
    }
  };

  return (
    <div className="acciones">
      <button type="button" className="boton" onClick={() => void lanzar()} disabled={enviando}>
        {enviando ? 'Lanzando…' : hayArtefactos ? 'Lanzar una corrida nueva' : 'Empezar el Discovery'}
      </button>
      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Estado de la corrida, refrescado mientras el worker trabaja (ID-75). */
function useRun(projectId: string, runId: string) {
  const [corrida, setCorrida] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      setCorrida(await api.run(projectId, runId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Se perdió la conexión con la API.');
    }
  }, [projectId, runId]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  // Solo se pregunta mientras hay algo que esperar: una corrida detenida en un
  // gate no cambia hasta que alguien decide.
  const trabajando = corrida === null || corrida.status === 'queued' || corrida.status === 'running';
  useEffect(() => {
    if (!trabajando) return;
    const id = setInterval(() => void cargar(), POLL_MS);
    return () => clearInterval(id);
  }, [trabajando, cargar]);

  return { corrida, error, recargar: cargar };
}

function RunPanel({
  projectId,
  runId,
  canEdit,
  artefactos,
  onChange,
}: {
  projectId: string;
  runId: string;
  canEdit: boolean;
  artefactos: ProjectArtifact[];
  onChange(): Promise<void>;
}) {
  const { corrida, error, recargar } = useRun(projectId, runId);
  const estadoAnterior = corrida?.status;

  // Cuando el worker termina un paso, se refresca lo que depende de él: los
  // artefactos aprobados y la lista de corridas.
  useEffect(() => {
    if (estadoAnterior === 'waiting' || estadoAnterior === 'completed' || estadoAnterior === 'failed') void onChange();
  }, [estadoAnterior, onChange]);

  const gate = corrida?.pending ?? null;
  const despues = async (accion: Promise<unknown>) => {
    await accion;
    await recargar();
  };

  return (
    <section className="tarjeta panel">
      <StageProgress states={stageStates(artefactos.map((a) => a.section), gate?.stage ?? null)} />

      {error && <p className="aviso aviso-error">{error}</p>}
      {corrida === null && <p className="cargando">Cargando corrida…</p>}

      {(corrida?.status === 'queued' || corrida?.status === 'running') && (
        <div className="trabajando" role="status">
          <span className="spinner" aria-hidden="true" />
          {corrida.status === 'queued' ? 'En cola…' : 'Los agentes están trabajando…'}
        </div>
      )}

      {corrida?.status === 'waiting' && gate?.type === 'answer-blockers' && (
        <BlockersPanel gate={gate} canEdit={canEdit} onAnswer={(answers) => despues(api.answer(projectId, runId, answers))} />
      )}
      {corrida?.status === 'waiting' && gate?.type === 'approve-stage' && (
        <ApprovalGate key={gate.stage} gate={gate} canEdit={canEdit} onDecide={(d) => despues(api.decide(projectId, runId, d))} />
      )}
      {corrida?.status === 'waiting' && gate === null && <p className="cargando">Leyendo qué espera la etapa…</p>}
    </section>
  );
}

const NOMBRE_SECCION: Record<string, string> = {
  discovery: 'Discovery (problema, usuarios y alcance)',
  dataModel: STAGE_LABEL['data-model'],
  apiSpec: STAGE_LABEL['api-design'],
  uxSpec: STAGE_LABEL['frontend-design'],
  architecture: STAGE_LABEL.architecture,
  documents: 'Documentos finales',
};

function ArtifactsPanel({ artefactos }: { artefactos: ProjectArtifact[] }) {
  if (artefactos.length === 0) return null;
  return (
    <section className="tarjeta panel">
      <h2>Aprobado</h2>
      <ul className="artefactos">
        {artefactos.map((a) => (
          <li key={a.section}>
            <strong>{NOMBRE_SECCION[a.section] ?? a.section}</strong>
            <span className="ayuda">
              versión {a.version} · {a.producedBy}
              {a.editedByHuman && ' · editado a mano'} · {new Date(a.approvedAt).toLocaleString('es-CL')}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
