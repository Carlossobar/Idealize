import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import {
  ApiSpec,
  DataModel,
  DiscoveryOutput,
  STAGE_ORDER,
  nextStage,
  type MemberWithUser,
  type ProjectArtifact,
  type RunSummary,
  type StageId,
} from '@idealize/schemas';
import { CircleAlert, CircleCheck, FileText, Play, RotateCw, UserPlus, X } from 'lucide-react';
import { ApiError, api, type ProjectWithRole, type RunDetail } from '../api/client';
import { AGENT_OF_STAGE, CandidateView, type ApprovedContext } from '../components/CandidateView';
import { AgentWorking } from '../components/AgentWorking';
import { CopilotDrawer } from '../components/CopilotDrawer';
import { DocumentsPanel } from '../components/DocumentsPanel';
import { Chispa } from '../components/Logo';
import { MembersPanel } from '../components/MembersPanel';
import { StageProgress, stageStates } from '../components/StageProgress';
import { ApprovalGate, BlockersPanel } from '../components/StageGate';
import { AvatarStack, Breadcrumb } from '../components/ui';
import { useProjectList } from '../projects/ProjectList';
import { SECTION_OF_STAGE, STAGE_LABEL } from '../stages';

/** Cada cuánto se pregunta por una corrida que el worker está procesando (ID-75). */
export const POLL_MS = 1500;

const ACTIVA = new Set(['queued', 'running', 'waiting']);

type Panel = 'miembros' | 'documentos' | null;

export function ProjectPage() {
  const { proyectoId = '' } = useParams();
  const estadoNavegacion = useLocation().state as { erroresDocumentos?: string[]; errorCorrida?: string | null } | null;
  const { reload: recargarLista } = useProjectList();
  const [proyecto, setProyecto] = useState<ProjectWithRole | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [artefactos, setArtefactos] = useState<ProjectArtifact[]>([]);
  const [corridas, setCorridas] = useState<RunSummary[] | null>(null);
  const [miembros, setMiembros] = useState<MemberWithUser[]>([]);
  const [nDocumentos, setNDocumentos] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [copiloto, setCopiloto] = useState(false);
  const [elegida, setElegida] = useState<StageId | null>(null);
  const [esperada, setEsperada] = useState<StageId | null>(null);

  const recargar = useCallback(async () => {
    const [a, c] = await Promise.all([api.artifacts(proyectoId), api.runs(proyectoId)]);
    setArtefactos(a.artifacts);
    setCorridas(c.runs);
  }, [proyectoId]);

  const recargarMiembros = useCallback(() => {
    api.members(proyectoId).then((r) => setMiembros(r.members)).catch(() => undefined);
    api.documents(proyectoId).then((r) => setNDocumentos(r.documents.length)).catch(() => undefined);
  }, [proyectoId]);

  useEffect(() => {
    setProyecto(null);
    setCorridas(null);
    setElegida(null);
    api
      .project(proyectoId)
      .then((p) => {
        setProyecto(p);
        recargarMiembros();
        return recargar();
      })
      .catch((cause: unknown) =>
        setError(
          cause instanceof ApiError
            ? { status: cause.status, message: cause.message }
            : { status: 0, message: 'No se pudo cargar el proyecto.' },
        ),
      );
  }, [proyectoId, recargar, recargarMiembros]);

  // ⌘J / Ctrl+J abre y cierra el Copiloto desde cualquier parte del proyecto.
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setCopiloto((v) => !v);
      }
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, []);

  const activa = corridas?.find((c) => ACTIVA.has(c.status)) ?? null;
  const { corrida, error: errorCorrida, recargar: recargarCorrida } = useRun(proyectoId, activa?.id ?? null);

  const alCambiarCorrida = useCallback(async () => {
    await recargar();
    void recargarLista();
  }, [recargar, recargarLista]);

  // Cuando el worker termina un paso, se refresca lo que depende de él.
  const estadoCorrida = corrida?.status;
  useEffect(() => {
    if (estadoCorrida === 'waiting' || estadoCorrida === 'completed' || estadoCorrida === 'failed') void alCambiarCorrida();
  }, [estadoCorrida, alCambiarCorrida]);

  const gate = corrida?.status === 'waiting' ? corrida.pending : null;
  const trabajando = corrida !== null && (corrida.status === 'queued' || corrida.status === 'running');
  // Etapa en la que trabajan los agentes. El checkpointer la sabe en cuanto
  // el worker toma la corrida; antes, la da la última decisión, porque los
  // artefactos recién se refrescan al llegar al gate siguiente.
  const progreso = corrida?.progress ?? null;
  const enCurso = !trabajando
    ? null
    : progreso && progreso.step !== 'between'
      ? progreso.stage
      : (esperada ?? STAGE_ORDER.find((s) => !artefactos.some((a) => a.section === SECTION_OF_STAGE[s])) ?? null);
  const estados = stageStates(
    artefactos.map((a) => a.section),
    gate?.stage ?? enCurso,
  );
  const contexto = useMemo(() => approvedContext(artefactos), [artefactos]);

  if (error) {
    // 404 es tanto "no existe" como "no participas": la API no distingue a
    // propósito, y la interfaz tampoco.
    return (
      <section className="estado-vacio">
        <h1>{error.status === 404 ? 'Este proyecto no existe o no tienes acceso' : 'No se pudo cargar'}</h1>
        <p>{error.status === 404 ? 'Pídele a su dueño que te invite.' : error.message}</p>
        <Link to="/" className="boton boton-secundario">
          Volver a mis proyectos
        </Link>
      </section>
    );
  }
  if (proyecto === null || corridas === null) return <ProjectSkeleton />;

  const puedeEditar = proyecto.role !== 'viewer';
  const ultima = corridas[0] ?? null;
  // Lo que se muestra: la etapa elegida en el stepper, o la que espera revisión,
  // o la última aprobada.
  const ultimaAprobada = [...STAGE_ORDER].reverse().find((s) => estados[s] === 'aprobada') ?? null;
  const visible = elegida && estados[elegida] !== 'pendiente' ? elegida : (gate?.stage ?? ultimaAprobada);
  /** Manda la decisión y anota en qué etapa trabajarán los agentes después. */
  const decidir = async (accion: Promise<unknown>, siguienteTrabajo: StageId | null) => {
    await accion;
    setEsperada(siguienteTrabajo);
    await recargarCorrida();
  };

  let cuerpo: ReactNode;
  if (gate && visible === gate.stage) {
    cuerpo =
      gate.type === 'answer-blockers' ? (
        <BlockersPanel gate={gate} canEdit={puedeEditar} onAnswer={(answers) => decidir(api.answer(proyectoId, activa!.id, answers), gate.stage)} />
      ) : (
        <ApprovalGate
          key={gate.stage}
          gate={gate}
          canEdit={puedeEditar}
          context={contexto}
          onDecide={(d) => decidir(api.decide(proyectoId, activa!.id, d), d.decision === 'approve' ? nextStage(gate.stage) : gate.stage)}
        />
      );
  } else if (visible && estados[visible] === 'aprobada') {
    const artefacto = artefactos.find((a) => a.section === SECTION_OF_STAGE[visible]);
    cuerpo = artefacto ? (
      <article className="tarjeta tarjeta-principal tarjeta-ancha">
        <p className="estado-linea texto-ok">
          <CircleCheck size={14} aria-hidden="true" /> Aprobada · versión {artefacto.version}
          {artefacto.editedByHuman && ' · editada a mano'} · {new Date(artefacto.approvedAt).toLocaleString('es-CL')}
        </p>
        <CandidateView stage={visible} candidate={artefacto.content} context={contexto} />
      </article>
    ) : (
      <article className="tarjeta tarjeta-principal">
        <p className="ayuda">Esta etapa ya pasó por su gate en la corrida en curso; su contenido queda guardado al aprobar la sección completa.</p>
      </article>
    );
  } else {
    cuerpo = null;
  }

  // Mientras trabajan, se muestra el esqueleto salvo que la persona haya
  // abierto una etapa ya aprobada para releerla.
  const mostrarTrabajo = trabajando && (elegida === null || estados[elegida] !== 'aprobada');

  return (
    <div className="pagina pagina-proyecto">
      <div className="cabecera-proyecto">
        <Breadcrumb items={[{ label: 'Proyectos', to: '/' }, { label: proyecto.title }]} />
        <div className="cabecera-acciones">
          <button type="button" className="boton boton-secundario boton-copiloto" onClick={() => setCopiloto((v) => !v)} aria-expanded={copiloto} aria-keyshortcuts="Meta+J Control+J">
            <span className="copiloto-icono chico" aria-hidden="true">
              <Chispa size={12} color="#fff" />
            </span>
            Copiloto
            <kbd>⌘J</kbd>
          </button>
          <button type="button" className="boton boton-secundario" onClick={() => setPanel('documentos')}>
            <FileText size={16} aria-hidden="true" />
            <span className="etiqueta-boton">Documentos{nDocumentos !== null && nDocumentos > 0 ? ` (${nDocumentos})` : ''}</span>
          </button>
          {miembros.length > 0 && <AvatarStack names={miembros.map((m) => m.displayName)} />}
          <button type="button" className="boton boton-secundario" onClick={() => setPanel('miembros')}>
            <UserPlus size={16} aria-hidden="true" />
            <span className="etiqueta-boton">{proyecto.role === 'owner' ? 'Invitar' : 'Miembros'}</span>
          </button>
        </div>
      </div>

      <header className="titulo-proyecto">
        <h1>{proyecto.title}</h1>
        <p className="idea">{proyecto.rawIdea}</p>
      </header>

      <StageProgress states={estados} selected={visible} onSelect={setElegida} />

      <Avisos
        documentos={estadoNavegacion?.erroresDocumentos ?? []}
        corrida={estadoNavegacion?.errorCorrida ?? null}
      />
      {errorCorrida && <p className="aviso aviso-error">{errorCorrida}</p>}

      {mostrarTrabajo && (
        <AgentWorking
          stage={enCurso}
          progress={corrida!.progress ?? null}
          // Entre dos pasos la corrida vuelve a la cola un instante: con
          // progreso, sigue siendo trabajo en curso y no una espera de turno.
          queued={corrida!.status === 'queued' && !corrida!.progress}
          since={corrida!.updatedAt}
          stalled={corrida!.stalled ?? false}
          {...(puedeEditar
            ? {
                onRestart: async () => {
                  await api.restartRun(proyectoId, corrida!.id);
                  await recargarCorrida();
                },
              }
            : {})}
        />
      )}
      {trabajando && !mostrarTrabajo && (
        <p className="aviso aviso-info" role="status">
          <span className="espera-chispa mini" aria-hidden="true">
            <Chispa size={14} color="var(--accent)" />
          </span>
          {enCurso ? `${AGENT_OF_STAGE[enCurso]} está trabajando en ${STAGE_LABEL[enCurso]}…` : 'Los agentes están trabajando…'}
        </p>
      )}

      {corrida?.status === 'waiting' && gate === null && <p className="cargando">Leyendo qué espera la etapa…</p>}

      {!activa && (
        <RunStatusCard
          ultima={ultima}
          hayArtefactos={artefactos.length > 0}
          puedeEditar={puedeEditar}
          projectId={proyectoId}
          onStarted={async (stage) => {
            // Un reintento sigue en la etapa que falló. Una corrida nueva parte
            // de la primera etapa sin aprobar, que es lo que se calcula sin `esperada`.
            setEsperada(stage);
            await alCambiarCorrida();
          }}
        />
      )}

      {!mostrarTrabajo && cuerpo}

      {panel && (
        <SidePanel titulo={panel === 'miembros' ? 'Miembros' : 'Documentos'} onClose={() => { setPanel(null); recargarMiembros(); }}>
          {panel === 'miembros' ? (
            <MembersPanel projectId={proyectoId} myRole={proyecto.role} ownerId={proyecto.ownerId} />
          ) : (
            <DocumentsPanel projectId={proyectoId} canEdit={puedeEditar} />
          )}
        </SidePanel>
      )}

      <CopilotDrawer
        projectId={proyectoId}
        open={copiloto}
        onClose={() => setCopiloto(false)}
        stage={visible ?? gate?.stage ?? null}
        gate={gate}
        canEdit={puedeEditar}
        tables={contexto.dataModel?.entities.length ?? (gate?.stage === 'data-model' && gate.type === 'approve-stage' ? (DataModel.safeParse(gate.candidate).data?.entities.length ?? null) : null)}
        documents={nDocumentos}
        onRequestChange={(note) => decidir(api.decide(proyectoId, activa!.id, { decision: 'reject', notes: [note] }), gate?.stage ?? null)}
      />
    </div>
  );
}

/** Lo aprobado, ya validado, para que las vistas crucen datos entre etapas. */
function approvedContext(artefactos: ProjectArtifact[]): ApprovedContext {
  const de = (section: string) => artefactos.find((a) => a.section === section)?.content;
  const discovery = DiscoveryOutput.safeParse(de('discovery'));
  const dataModel = DataModel.safeParse(de('dataModel'));
  const apiSpec = ApiSpec.safeParse(de('apiSpec'));
  return {
    ...(discovery.success ? { discovery: discovery.data } : {}),
    ...(dataModel.success ? { dataModel: dataModel.data } : {}),
    ...(apiSpec.success ? { apiSpec: apiSpec.data } : {}),
  };
}

/** Estado de la corrida, refrescado mientras el worker trabaja (ID-75). */
function useRun(projectId: string, runId: string | null) {
  const [corrida, setCorrida] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    if (runId === null) return;
    try {
      setCorrida(await api.run(projectId, runId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Se perdió la conexión con la API.');
    }
  }, [projectId, runId]);

  useEffect(() => {
    setCorrida(null);
    void cargar();
  }, [cargar]);

  // Solo se pregunta mientras hay algo que esperar: una corrida detenida en un
  // gate no cambia hasta que alguien decide.
  const trabajando = runId !== null && (corrida === null || corrida.status === 'queued' || corrida.status === 'running');
  useEffect(() => {
    if (!trabajando) return;
    const id = setInterval(() => void cargar(), POLL_MS);
    return () => clearInterval(id);
  }, [trabajando, cargar]);

  return { corrida: runId === null ? null : corrida, error, recargar: cargar };
}

function Avisos({ documentos, corrida }: { documentos: string[]; corrida: string | null }) {
  if (documentos.length === 0 && corrida === null) return null;
  return (
    <div role="alert" className="aviso aviso-error">
      {corrida && <p>La corrida no arrancó: {corrida}</p>}
      {documentos.length > 0 && (
        <>
          Algunos documentos no se subieron:
          <ul>
            {documentos.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function RunStatusCard({
  ultima,
  hayArtefactos,
  puedeEditar,
  projectId,
  onStarted,
}: {
  ultima: RunSummary | null;
  hayArtefactos: boolean;
  puedeEditar: boolean;
  projectId: string;
  /** `stage`: la etapa en la que se espera que retome, si se sabe. */
  onStarted(stage: StageId | null): Promise<void>;
}) {
  const [enviando, setEnviando] = useState<'nueva' | 'reintento' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fallida = ultima?.status === 'failed';
  const [fallo, setFallo] = useState<RunDetail['failure']>(null);

  // El motivo del fallo vive en el detalle de la corrida, no en la lista.
  useEffect(() => {
    setFallo(null);
    if (!fallida || !ultima) return;
    let vigente = true;
    api
      .run(projectId, ultima.id)
      .then((detalle) => vigente && setFallo(detalle.failure ?? null))
      .catch(() => undefined);
    return () => {
      vigente = false;
    };
  }, [fallida, ultima, projectId]);

  const lanzar = async () => {
    setEnviando('nueva');
    setError(null);
    try {
      await api.startRun(projectId);
      await onStarted(null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo lanzar la corrida.');
      setEnviando(null);
    }
  };

  /** Sigue la corrida fallida desde el paso que falló, sin repetir las etapas anteriores. */
  const reintentar = async () => {
    setEnviando('reintento');
    setError(null);
    try {
      await api.restartRun(projectId, ultima!.id);
      await onStarted(fallo?.stage ?? null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo reintentar la corrida.');
      setEnviando(null);
    }
  };

  const dondeFallo = fallo?.stage ? ` en ${STAGE_LABEL[fallo.stage]}` : '';
  const [icono, titulo, texto] =
    fallida
      ? [
          <CircleAlert key="i" size={18} className="texto-error" />,
          `La última corrida falló${dondeFallo}`,
          'Reintentar sigue desde el paso que falló, sin repetir lo que ya pasó. Una corrida nueva parte desde lo aprobado.',
        ]
      : ultima?.status === 'completed'
        ? [<CircleCheck key="i" size={18} className="texto-ok" />, 'Especificación lista', 'La última corrida terminó las ocho etapas. Revisa cada una en el stepper.']
        : [<Chispa key="i" size={18} color="var(--accent)" />, hayArtefactos ? 'Sin corrida en curso' : 'Todo listo para empezar', 'A1 Discovery lee la idea y los documentos, y te pregunta lo que falte.'];

  return (
    <section className={`tarjeta estado-corrida estado-${ultima?.status ?? 'nueva'}`}>
      <span className="estado-corrida-icono" aria-hidden="true">
        {icono}
      </span>
      <div>
        <h2>{titulo}</h2>
        <p className="ayuda">{texto}</p>
        {fallo && <p className="ayuda estado-corrida-motivo">Motivo: {fallo.error}</p>}
        {!puedeEditar && <p className="ayuda">Tu rol es de lectura: un editor tiene que lanzar la corrida.</p>}
        {error && (
          <p role="alert" className="aviso aviso-error">
            {error}
          </p>
        )}
      </div>
      {puedeEditar && (
        <span className="estado-corrida-acciones">
          {fallida && (
            <button type="button" className="boton boton-negro" onClick={() => void reintentar()} disabled={enviando !== null}>
              <RotateCw size={16} aria-hidden="true" />
              {enviando === 'reintento' ? 'Reintentando…' : `Reintentar${dondeFallo ? ` desde ${STAGE_LABEL[fallo!.stage!]}` : ''}`}
            </button>
          )}
          <button
            type="button"
            className={`boton ${fallida ? 'boton-secundario' : 'boton-negro'}`}
            onClick={() => void lanzar()}
            disabled={enviando !== null}
          >
            {hayArtefactos ? <RotateCw size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            {enviando === 'nueva' ? 'Lanzando…' : hayArtefactos ? 'Lanzar una corrida nueva' : 'Empezar el Discovery'}
          </button>
        </span>
      )}
    </section>
  );
}

/** Panel lateral para miembros y documentos, sin salir del proyecto. */
function SidePanel({ titulo, onClose, children }: { titulo: string; onClose(): void; children: ReactNode }) {
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [onClose]);
  return (
    <>
      <div className="velo visible" onClick={onClose} aria-hidden="true" />
      <aside className="panel-lateral" role="dialog" aria-modal="true" aria-label={titulo}>
        <header>
          <button type="button" className="boton-icono" onClick={onClose} aria-label={`Cerrar ${titulo.toLowerCase()}`} autoFocus>
            <X size={18} />
          </button>
        </header>
        {children}
      </aside>
    </>
  );
}

function ProjectSkeleton() {
  return (
    <div className="pagina" aria-busy="true">
      <p className="solo-lector">Cargando proyecto…</p>
      <div className="esqueleto linea media" />
      <div className="esqueleto titulo" />
      <div className="esqueleto linea ancha" />
      <div className="esqueleto bloque" />
    </div>
  );
}
