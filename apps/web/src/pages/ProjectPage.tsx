import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import {
  ApiSpec,
  DiscoveryOutput,
  DataModel,
  STAGE_ORDER,
  nextStage,
  type MemberWithUser,
  type ProjectArtifact,
  type RunSummary,
  type StageId,
} from '@idealize/schemas';
import {
  BookOpen,
  CircleAlert,
  CircleCheck,
  FileStack,
  MessagesSquare,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  RotateCw,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { ApiError, api, type ProjectWithRole, type RunDetail, type SourcesState } from '../api/client';
import { AGENT_OF_STAGE, CandidateView, type ApprovedContext } from '../components/CandidateView';
import { AgentWorking } from '../components/AgentWorking';
import { Chispa } from '../components/Logo';
import { MembersPanel } from '../components/MembersPanel';
import { SourcesPanel } from '../components/SourcesPanel';
import { StageChat, ChatNote } from '../components/StageChat';
import { StageProgress, stageStates } from '../components/StageProgress';
import { ApprovalGate, BlockersPanel } from '../components/StageGate';
import { AvatarStack, Breadcrumb } from '../components/ui';
import { useProjectList } from '../projects/ProjectList';
import { SECTION_OF_STAGE, STAGE_LABEL } from '../stages';

/** Cada cuánto se pregunta por una corrida que el worker está procesando (ID-75). */
export const POLL_MS = 1500;

const ACTIVA = new Set(['queued', 'running', 'waiting']);

/** Lo que muestra el lienzo junto al chat. */
type Pestana = 'propuesta' | 'documentos' | 'fuentes';
/** En pantallas angostas, chat y lienzo no caben juntos: se ve uno a la vez. */
type VistaMovil = 'chat' | 'lienzo';

export function ProjectPage() {
  const { proyectoId = '' } = useParams();
  const estadoNavegacion = useLocation().state as { erroresDocumentos?: string[]; errorCorrida?: string | null } | null;
  const { reload: recargarLista } = useProjectList();
  const [proyecto, setProyecto] = useState<ProjectWithRole | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [artefactos, setArtefactos] = useState<ProjectArtifact[]>([]);
  const [corridas, setCorridas] = useState<RunSummary[] | null>(null);
  const [miembros, setMiembros] = useState<MemberWithUser[]>([]);
  const [fuentes, setFuentes] = useState<SourcesState | null>(null);
  const [miembrosAbierto, setMiembrosAbierto] = useState(false);
  const [elegida, setElegida] = useState<StageId | null>(null);
  const [esperada, setEsperada] = useState<StageId | null>(null);
  const [pestana, setPestana] = useState<Pestana>('propuesta');
  const [lienzo, setLienzo] = useState(true);
  const [vistaMovil, setVistaMovil] = useState<VistaMovil>('chat');
  const [resaltada, setResaltada] = useState<number | null>(null);
  const [ranuraDecision, setRanuraDecision] = useState<HTMLDivElement | null>(null);

  const recargar = useCallback(async () => {
    const [a, c] = await Promise.all([api.artifacts(proyectoId), api.runs(proyectoId)]);
    setArtefactos(a.artifacts);
    setCorridas(c.runs);
  }, [proyectoId]);

  const recargarFuentes = useCallback(async () => {
    setFuentes(await api.sources(proyectoId));
  }, [proyectoId]);

  const recargarMiembros = useCallback(() => {
    api.members(proyectoId).then((r) => setMiembros(r.members)).catch(() => undefined);
  }, [proyectoId]);

  useEffect(() => {
    setProyecto(null);
    setCorridas(null);
    setFuentes(null);
    setElegida(null);
    api
      .project(proyectoId)
      .then((p) => {
        setProyecto(p);
        recargarMiembros();
        recargarFuentes().catch(() => undefined);
        return recargar();
      })
      .catch((cause: unknown) =>
        setError(
          cause instanceof ApiError
            ? { status: cause.status, message: cause.message }
            : { status: 0, message: 'No se pudo cargar el proyecto.' },
        ),
      );
  }, [proyectoId, recargar, recargarMiembros, recargarFuentes]);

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

  // Una propuesta nueva se abre sola en el lienzo: es lo que hay que revisar.
  const etapaDelGate = gate?.stage ?? null;
  useEffect(() => {
    if (etapaDelGate !== null) {
      setPestana('propuesta');
      setLienzo(true);
    }
  }, [etapaDelGate]);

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
  // o en la que trabajan los agentes, o la última aprobada.
  const ultimaAprobada = [...STAGE_ORDER].reverse().find((s) => estados[s] === 'aprobada') ?? null;
  const visible = elegida && estados[elegida] !== 'pendiente' ? elegida : (gate?.stage ?? enCurso ?? ultimaAprobada);
  const nFuentes = fuentes?.sources.length ?? 0;

  /** Manda la decisión y anota en qué etapa trabajarán los agentes después. */
  const decidir = async (accion: Promise<unknown>, siguienteTrabajo: StageId | null) => {
    await accion;
    setEsperada(siguienteTrabajo);
    await recargarCorrida();
  };

  const abrirLienzo = (cual: Pestana) => {
    setPestana(cual);
    setLienzo(true);
    setVistaMovil('lienzo');
  };
  const citar = (n: number) => {
    setResaltada(n);
    abrirLienzo('fuentes');
  };

  // --- Lo que dice el chat sobre la corrida, al final del hilo -----------------
  const gateVisible = gate !== null && visible === gate.stage ? gate : null;
  const artefactoVisible = visible ? artefactos.find((a) => a.section === SECTION_OF_STAGE[visible]) : undefined;
  let estadoEnChat: ReactNode = null;
  if (!activa) {
    estadoEnChat = (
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
    );
  } else if (trabajando && (visible === enCurso || visible === null)) {
    estadoEnChat = (
      <ChatNote>
        <p className="estado-linea">
          <span className="espera-chispa mini" aria-hidden="true">
            <Chispa size={14} color="var(--accent)" />
          </span>
          {enCurso ? `${AGENT_OF_STAGE[enCurso]} está trabajando en ${STAGE_LABEL[enCurso]}…` : 'Los agentes están trabajando…'}
        </p>
        <p className="ayuda">Puedes seguir conversando mientras tanto. La propuesta aparecerá en el lienzo.</p>
      </ChatNote>
    );
  } else if (gateVisible?.type === 'answer-blockers') {
    estadoEnChat = (
      <ChatNote tone="error">
        <BlockersPanel gate={gateVisible} canEdit={puedeEditar} onAnswer={(answers) => decidir(api.answer(proyectoId, activa.id, answers), gateVisible.stage)} />
      </ChatNote>
    );
  } else if (gateVisible?.type === 'approve-stage') {
    estadoEnChat = (
      <ChatNote>
        <p>
          <strong>Propuesta lista para {STAGE_LABEL[gateVisible.stage]}.</strong> Revísala en el lienzo
          {gateVisible.warnings.length > 0 ? ` (el validador dejó ${gateVisible.warnings.length} observación${gateVisible.warnings.length === 1 ? '' : 'es'})` : ''}, pregúntame lo que quieras y decide abajo.
        </p>
        <button type="button" className="boton boton-secundario boton-chico" onClick={() => abrirLienzo('propuesta')}>
          <BookOpen size={14} aria-hidden="true" /> Ver la propuesta
        </button>
      </ChatNote>
    );
  } else if (visible && estados[visible] === 'aprobada') {
    estadoEnChat = (
      <ChatNote tone="ok">
        <p className="estado-linea texto-ok">
          <CircleCheck size={14} aria-hidden="true" /> {STAGE_LABEL[visible]} está aprobada
          {artefactoVisible ? ` · versión ${artefactoVisible.version}` : ''}.
        </p>
        <button type="button" className="boton boton-secundario boton-chico" onClick={() => abrirLienzo('propuesta')}>
          <BookOpen size={14} aria-hidden="true" /> Ver lo aprobado
        </button>
      </ChatNote>
    );
  }

  // --- La pestaña Propuesta del lienzo -----------------------------------------
  let propuesta: ReactNode;
  if (gateVisible?.type === 'approve-stage') {
    propuesta = (
      <ApprovalGate
        key={gateVisible.stage}
        gate={gateVisible}
        canEdit={puedeEditar}
        context={contexto}
        decisionContainer={ranuraDecision}
        onDecide={(d) => decidir(api.decide(proyectoId, activa!.id, d), d.decision === 'approve' ? nextStage(gateVisible.stage) : gateVisible.stage)}
      />
    );
  } else if (trabajando && corrida && (visible === enCurso || visible === null)) {
    propuesta = (
      <AgentWorking
        stage={enCurso}
        progress={corrida.progress ?? null}
        // Entre dos pasos la corrida vuelve a la cola un instante: con
        // progreso, sigue siendo trabajo en curso y no una espera de turno.
        queued={corrida.status === 'queued' && !corrida.progress}
        since={corrida.updatedAt}
        stalled={corrida.stalled ?? false}
        {...(puedeEditar
          ? {
              onRestart: async () => {
                await api.restartRun(proyectoId, corrida.id);
                await recargarCorrida();
              },
            }
          : {})}
      />
    );
  } else if (visible && estados[visible] === 'aprobada') {
    propuesta = artefactoVisible ? (
      <article className="tarjeta tarjeta-principal tarjeta-ancha">
        <p className="estado-linea texto-ok">
          <CircleCheck size={14} aria-hidden="true" /> Aprobada · versión {artefactoVisible.version}
          {artefactoVisible.editedByHuman && ' · editada a mano'} · {new Date(artefactoVisible.approvedAt).toLocaleString('es-CL')}
        </p>
        <CandidateView stage={visible} candidate={artefactoVisible.content} context={contexto} />
      </article>
    ) : (
      <p className="ayuda lienzo-vacio">Esta etapa ya pasó por su gate en la corrida en curso; su contenido queda guardado al aprobar la sección completa.</p>
    );
  } else if (gateVisible?.type === 'answer-blockers') {
    propuesta = <p className="ayuda lienzo-vacio">El agente necesita que respondas sus preguntas en el chat antes de proponer.</p>;
  } else {
    propuesta = (
      <div className="lienzo-vacio">
        <Chispa size={28} color="var(--accent)" />
        <p>{visible ? `La propuesta de ${STAGE_LABEL[visible]} aparecerá aquí cuando el agente termine.` : 'Las propuestas de cada etapa aparecen aquí.'}</p>
      </div>
    );
  }

  const conPropuesta = gateVisible?.type === 'approve-stage';

  return (
    <div className="pagina pagina-proyecto pagina-chat">
      <div className="cabecera-proyecto">
        <Breadcrumb items={[{ label: 'Proyectos', to: '/' }, { label: proyecto.title }]} />
        <div className="cabecera-acciones">
          <button type="button" className="boton boton-secundario" onClick={() => abrirLienzo('fuentes')}>
            <Sparkles size={16} aria-hidden="true" />
            <span className="etiqueta-boton">Fuentes{nFuentes > 0 ? ` (${nFuentes})` : ''}</span>
          </button>
          {miembros.length > 0 && <AvatarStack names={miembros.map((m) => m.displayName)} />}
          <button type="button" className="boton boton-secundario" onClick={() => setMiembrosAbierto(true)}>
            <UserPlus size={16} aria-hidden="true" />
            <span className="etiqueta-boton">{proyecto.role === 'owner' ? 'Invitar' : 'Miembros'}</span>
          </button>
        </div>
      </div>

      <header className="titulo-proyecto">
        <EditableTitle
          proyecto={proyecto}
          canEdit={puedeEditar}
          onSaved={(p) => {
            setProyecto(p);
            void recargarLista();
          }}
        />
        <details className="idea-plegable">
          <summary>La idea, como la escribiste</summary>
          <p className="idea">{proyecto.rawIdea}</p>
        </details>
      </header>

      <StageProgress states={estados} selected={visible} onSelect={setElegida} />

      <Avisos documentos={estadoNavegacion?.erroresDocumentos ?? []} corrida={estadoNavegacion?.errorCorrida ?? null} />
      {errorCorrida && <p className="aviso aviso-error">{errorCorrida}</p>}

      <div className="vista-movil" role="tablist" aria-label="Qué ver">
        <button type="button" role="tab" aria-selected={vistaMovil === 'chat'} onClick={() => setVistaMovil('chat')}>
          <MessagesSquare size={14} aria-hidden="true" /> Chat
        </button>
        <button type="button" role="tab" aria-selected={vistaMovil === 'lienzo'} onClick={() => { setVistaMovil('lienzo'); setLienzo(true); }}>
          <BookOpen size={14} aria-hidden="true" /> Lienzo{conPropuesta ? ' ·' : ''}
        </button>
      </div>

      <div className={`etapa-split${lienzo ? ' con-lienzo' : ''} movil-${vistaMovil}`}>
        <StageChat
          projectId={proyectoId}
          stage={visible}
          agent={visible ? AGENT_OF_STAGE[visible] : null}
          gate={gate}
          canEdit={puedeEditar}
          sourceCount={nFuentes}
          onCite={citar}
          onAttach={() => abrirLienzo('fuentes')}
          onRequestChange={(note) => decidir(api.decide(proyectoId, activa!.id, { decision: 'reject', notes: [note] }), gate?.stage ?? null)}
          status={estadoEnChat}
          decisionRef={setRanuraDecision}
        />

        {lienzo ? (
          <aside className="lienzo" aria-label="Lienzo de la etapa">
            <div className="lienzo-cabecera">
              <div className="lienzo-pestanas" role="tablist" aria-label="Contenido del lienzo">
                <button type="button" role="tab" aria-selected={pestana === 'propuesta'} onClick={() => setPestana('propuesta')}>
                  <BookOpen size={14} aria-hidden="true" /> {visible ? STAGE_LABEL[visible] : 'Propuesta'}
                  {conPropuesta && <span className="punto" aria-label="espera tu revisión" />}
                </button>
                <button type="button" role="tab" aria-selected={pestana === 'documentos'} onClick={() => setPestana('documentos')}>
                  <FileStack size={14} aria-hidden="true" /> Documentos <span className="etiqueta">{artefactos.length}</span>
                </button>
                <button type="button" role="tab" aria-selected={pestana === 'fuentes'} onClick={() => setPestana('fuentes')}>
                  <Sparkles size={14} aria-hidden="true" /> Fuentes <span className="etiqueta">{nFuentes}</span>
                </button>
              </div>
              <button type="button" className="boton-icono lienzo-cerrar" onClick={() => { setLienzo(false); setVistaMovil('chat'); }} aria-label="Cerrar el lienzo">
                <PanelRightClose size={18} />
              </button>
            </div>
            <div className="lienzo-cuerpo" role="tabpanel">
              {pestana === 'propuesta' && propuesta}
              {pestana === 'documentos' && (
                <GeneratedDocuments
                  artefactos={artefactos}
                  onOpen={(stage) => {
                    setElegida(stage);
                    setPestana('propuesta');
                  }}
                />
              )}
              {pestana === 'fuentes' && (
                <SourcesPanel projectId={proyectoId} canEdit={puedeEditar} highlight={resaltada} state={fuentes} reload={recargarFuentes} />
              )}
            </div>
          </aside>
        ) : (
          <button type="button" className="lienzo-abrir" onClick={() => setLienzo(true)} aria-label="Abrir el lienzo">
            <PanelRightOpen size={18} />
            {conPropuesta && <span className="punto" aria-hidden="true" />}
          </button>
        )}
      </div>

      {/* La propuesta vive en el lienzo; si está cerrado, la decisión igual tiene que estar en el chat. */}
      {gateVisible?.type === 'approve-stage' && (!lienzo || pestana !== 'propuesta') && (
        <div hidden>{propuesta}</div>
      )}

      {miembrosAbierto && (
        <SidePanel titulo="Miembros" onClose={() => { setMiembrosAbierto(false); recargarMiembros(); }}>
          <MembersPanel projectId={proyectoId} myRole={proyecto.role} ownerId={proyecto.ownerId} />
        </SidePanel>
      )}
    </div>
  );
}

/** Título del proyecto, editable en el lugar: lo propuso la IA y se puede afinar. */
function EditableTitle({
  proyecto,
  canEdit,
  onSaved,
}: {
  proyecto: ProjectWithRole;
  canEdit: boolean;
  onSaved(p: ProjectWithRole): void;
}) {
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState(proyecto.title);
  const [error, setError] = useState<string | null>(null);

  const guardar = async () => {
    const limpio = valor.trim();
    setEditando(false);
    if (limpio === '' || limpio === proyecto.title) {
      setValor(proyecto.title);
      return;
    }
    try {
      const actualizado = await api.renameProject(proyecto.id, limpio, proyecto.version);
      setError(null);
      onSaved({ ...actualizado, role: proyecto.role });
    } catch (cause) {
      setValor(proyecto.title);
      setError(cause instanceof ApiError ? cause.message : 'No se pudo cambiar el título.');
    }
  };

  if (editando) {
    return (
      <input
        className="titulo-editable"
        aria-label="Título del proyecto"
        value={valor}
        maxLength={200}
        autoFocus
        onChange={(e) => setValor(e.target.value)}
        onBlur={() => void guardar()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void guardar();
          if (e.key === 'Escape') {
            setValor(proyecto.title);
            setEditando(false);
          }
        }}
      />
    );
  }
  return (
    <div className="titulo-fila">
      <h1>{proyecto.title}</h1>
      {canEdit && (
        <button type="button" className="boton-icono" onClick={() => setEditando(true)} aria-label="Editar el título">
          <Pencil size={16} />
        </button>
      )}
      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Lo que los agentes ya produjeron y una persona aprobó, por etapa. */
function GeneratedDocuments({ artefactos, onOpen }: { artefactos: ProjectArtifact[]; onOpen(stage: StageId): void }) {
  // Una sección cubre una o varias etapas: se abre en la última de ellas.
  const filas = STAGE_ORDER.filter((s, i) => SECTION_OF_STAGE[s] !== SECTION_OF_STAGE[STAGE_ORDER[i + 1] ?? s] || i === STAGE_ORDER.length - 1)
    .map((stage) => ({ stage, artefacto: artefactos.find((a) => a.section === SECTION_OF_STAGE[stage]) }))
    .filter((f) => f.artefacto !== undefined);

  if (filas.length === 0) {
    return (
      <div className="lienzo-vacio">
        <FileStack size={28} aria-hidden="true" />
        <p>Los documentos aparecen aquí a medida que apruebas las etapas: el Discovery, el modelo de datos, la API, el frontend, la arquitectura y la especificación final.</p>
      </div>
    );
  }
  return (
    <ul className="documentos-generados">
      {filas.map(({ stage, artefacto }) => (
        <li key={stage}>
          <button type="button" onClick={() => onOpen(stage)}>
            <FileStack size={16} aria-hidden="true" />
            <span>
              <strong>{DOCUMENTO_DE[SECTION_OF_STAGE[stage]] ?? STAGE_LABEL[stage]}</strong>
              <small className="ayuda">
                {AGENT_OF_STAGE[stage]} · versión {artefacto!.version}
                {artefacto!.editedByHuman ? ' · editado a mano' : ''} · {new Date(artefacto!.approvedAt).toLocaleDateString('es-CL')}
              </small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const DOCUMENTO_DE: Record<string, string> = {
  discovery: 'Discovery: problema, usuarios y alcance',
  dataModel: 'Modelo de datos',
  apiSpec: 'Especificación de la API',
  uxSpec: 'Diseño del frontend',
  architecture: 'Decisión de arquitectura',
  documents: 'Especificación final',
};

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
