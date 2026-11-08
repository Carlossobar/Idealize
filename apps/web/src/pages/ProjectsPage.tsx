import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, FileText, Lightbulb, Link2, Paperclip, X } from 'lucide-react';
import { ApiError, api } from '../api/client';
import { useAuthState } from '../auth/AuthContext';
import { ACCEPTED, uploadAll } from '../components/DocumentsPanel';
import { Breadcrumb, StatusDot, STATUS_LABEL } from '../components/ui';
import { useProjectList, type ProjectOverview, type ProjectStatus } from '../projects/ProjectList';
import { STAGE_LABEL, STAGE_ORDER } from '../stages';

/**
 * Título a partir de la idea, sin modelo. Ya no se usa al crear —la API lo
 * propone con IA y cae a esta misma regla si no puede—, pero se exporta para
 * quien lo necesite en la interfaz.
 */
export { titleFromIdea } from '@idealize/schemas';

type Filtro = 'todos' | 'revision' | 'terminados';

/** Mis proyectos (ID-39): solo aquellos donde participo, nunca "todos". */
export function ProjectsPage() {
  const { items, error } = useProjectList();
  const [filtro, setFiltro] = useState<Filtro>('todos');

  const visibles = (items ?? []).filter(
    (i) => filtro === 'todos' || (filtro === 'revision' ? i.status === 'revision' : i.status === 'lista'),
  );

  return (
    <div className="pagina">
      <Breadcrumb items={[{ label: 'Proyectos' }]} />
      <NewProjectBox primera={items?.length === 0} />

      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
      {items === null && !error && <ProjectsSkeleton />}

      {items && items.length > 0 && (
        <section className="tus-proyectos" aria-labelledby="tus-proyectos">
          <div className="seccion-cabecera">
            <h2 id="tus-proyectos">Tus proyectos</h2>
            <div className="segmentos" role="group" aria-label="Filtrar proyectos">
              {(
                [
                  ['todos', 'Todos'],
                  ['revision', 'Esperan tu revisión'],
                  ['terminados', 'Terminados'],
                ] as const
              ).map(([id, label]) => (
                <button key={id} type="button" className={filtro === id ? 'segmento activo' : 'segmento'} aria-pressed={filtro === id} onClick={() => setFiltro(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {visibles.length === 0 ? (
            <p className="vacio-suave">Ningún proyecto en este filtro.</p>
          ) : (
            <ul className="lista-proyectos">
              {visibles.map((item) => (
                <li key={item.project.id}>
                  <ProjectCard item={item} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

const hace = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return h < 48 ? 'ayer' : new Date(iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' });
};

const ESTADO_TEXTO = (item: ProjectOverview): string =>
  item.status === 'revision' && item.pendingStage
    ? `Esperando tu revisión: ${STAGE_LABEL[item.pendingStage]}`
    : STATUS_LABEL[item.status];

const CLASE_ESTADO: Record<ProjectStatus, string> = {
  revision: 'texto-acento',
  trabajando: 'texto-suave',
  lista: 'texto-ok',
  fallida: 'texto-error',
  'sin-corrida': 'texto-suave',
};

function ProjectCard({ item }: { item: ProjectOverview }) {
  const { project, status, approvedStages, pendingStage } = item;
  const actual = pendingStage ? STAGE_ORDER.indexOf(pendingStage) : status === 'trabajando' ? approvedStages : -1;
  return (
    <Link to={`/proyectos/${project.id}`} className="tarjeta tarjeta-proyecto">
      <div className="tarjeta-proyecto-cabeza">
        <StatusDot status={status} />
        <span className="ayuda">{hace(item.lastRun?.updatedAt ?? project.updatedAt)}</span>
      </div>
      <h3>{project.title}</h3>
      <div className="barra-etapas" role="img" aria-label={`${approvedStages} de ${STAGE_ORDER.length} etapas aprobadas`}>
        {STAGE_ORDER.map((s, i) => (
          <span key={s} className={i < approvedStages ? 'tramo hecho' : i === actual ? 'tramo actual' : 'tramo'} />
        ))}
      </div>
      <div className="tarjeta-proyecto-pie">
        <span className={CLASE_ESTADO[status]}>{ESTADO_TEXTO(item)}</span>
        <span className="mono ayuda">
          {approvedStages}/{STAGE_ORDER.length}
        </span>
      </div>
    </Link>
  );
}

function ProjectsSkeleton() {
  return (
    <ul className="lista-proyectos" aria-busy="true" aria-label="Cargando proyectos">
      {[0, 1, 2].map((i) => (
        <li key={i} className="tarjeta esqueleto" style={{ height: 150 }} />
      ))}
    </ul>
  );
}

/**
 * La caja de la idea (desktop-02): escribir, adjuntar documentos y empezar. Al
 * empezar se crea el proyecto, se suben los documentos y se lanza la corrida,
 * para que al llegar al proyecto A1 ya esté trabajando.
 */
function NewProjectBox({ primera }: { primera: boolean }) {
  const { config } = useAuthState();
  const { reload } = useProjectList();
  const navigate = useNavigate();
  const archivoRef = useRef<HTMLInputElement>(null);
  const [idea, setIdea] = useState('');
  const [tituloEjemplo, setTituloEjemplo] = useState<string | null>(null);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [enlaces, setEnlaces] = useState<string[]>([]);
  const [enlace, setEnlace] = useState<string | null>(null);
  const [ejemplos, setEjemplos] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enDemo = config.llm.mode === 'demo' && config.demoIdeas.length > 0;

  const crear = async (evento?: FormEvent) => {
    evento?.preventDefault();
    if (idea.trim() === '' || enviando) return;
    setEnviando(true);
    setError(null);
    try {
      // Sin título: la API lo propone a partir de la idea. Una idea de ejemplo trae el suyo.
      const proyecto = await api.createProject({ ...(tituloEjemplo ? { title: tituloEjemplo } : {}), rawIdea: idea.trim() });
      // El proyecto ya existe: un documento rechazado o una corrida que no
      // arranca no deben deshacerlo. Se avisa en la página del proyecto.
      const erroresDocumentos = [...(await uploadAll(proyecto.id, archivos)), ...(await addAllLinks(proyecto.id, enlaces))];
      // Con fuentes, el brief se escribe mientras A1 trabaja: no se espera.
      // Los especialistas leen el brief vigente cada vez que corren.
      if (archivos.length + enlaces.length > erroresDocumentos.length) void api.writeBrief(proyecto.id).catch(() => undefined);
      const errorCorrida = await api
        .startRun(proyecto.id)
        .then(() => null)
        .catch((cause: unknown) => (cause instanceof ApiError ? cause.message : 'No se pudo lanzar la corrida.'));
      void reload();
      navigate(`/proyectos/${proyecto.id}`, { state: { erroresDocumentos, errorCorrida } });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo crear el proyecto.');
      setEnviando(false);
    }
  };

  const alTeclear = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void crear();
  };

  return (
    <section className="hero" aria-labelledby="hero-titulo">
      <h1 id="hero-titulo">{primera ? 'Empieza con tu primera idea' : '¿Qué quieres construir?'}</h1>
      <form className="caja-idea" onSubmit={crear}>
        <textarea
          aria-label="Tu idea"
          placeholder="Cuéntala como se la contarías a alguien: qué duele hoy, a quién, y qué te gustaría que pasara."
          value={idea}
          rows={3}
          onChange={(e) => {
            setIdea(e.target.value);
            setTituloEjemplo(null);
          }}
          onKeyDown={alTeclear}
        />
        {enlaces.length > 0 && (
          <ul className="adjuntos" aria-label="Enlaces de referencia">
            {enlaces.map((u) => (
              <li key={u} className="adjunto">
                <Link2 size={14} aria-hidden="true" />
                <span className="truncar">{u}</span>
                <button type="button" aria-label={`Quitar ${u}`} onClick={() => setEnlaces((xs) => xs.filter((x) => x !== u))}>
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {enlace !== null && (
          <div className="caja-enlace">
            <Link2 size={14} aria-hidden="true" />
            <input
              autoFocus
              type="text"
              inputMode="url"
              aria-label="Enlace de referencia"
              placeholder="https://… un sitio de referencia, una guía de marca, un artículo"
              value={enlace}
              onChange={(e) => setEnlace(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const limpio = enlace.trim();
                  if (limpio && !enlaces.includes(limpio)) setEnlaces((xs) => [...xs, limpio]);
                  setEnlace(null);
                }
                if (e.key === 'Escape') setEnlace(null);
              }}
            />
          </div>
        )}
        {archivos.length > 0 && (
          <ul className="adjuntos" aria-label="Documentos adjuntos">
            {archivos.map((a) => (
              <li key={a.name} className="adjunto">
                <FileText size={14} aria-hidden="true" />
                <span className="truncar">{a.name}</span>
                <button type="button" aria-label={`Quitar ${a.name}`} onClick={() => setArchivos((xs) => xs.filter((x) => x !== a))}>
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="caja-idea-acciones">
          <button type="button" className="boton-chip" onClick={() => archivoRef.current?.click()} title="Brief, actas o requisitos: PDF, Word, Markdown o texto, hasta 10 MB">
            <Paperclip size={14} aria-hidden="true" />
            Adjuntar
          </button>
          <button type="button" className="boton-chip" onClick={() => setEnlace('')} title="Sitios, guías de marca o artículos que sirvan de referencia">
            <Link2 size={14} aria-hidden="true" />
            Enlace
          </button>
          <input
            ref={archivoRef}
            type="file"
            accept={ACCEPTED}
            multiple
            hidden
            aria-label="Documentos del proyecto"
            onChange={(e) => {
              const nuevos = [...(e.target.files ?? [])];
              e.target.value = '';
              setArchivos((xs) => [...xs, ...nuevos.filter((n) => !xs.some((x) => x.name === n.name))]);
            }}
          />
          {enDemo && (
            <div className="menu-contenedor">
              <button type="button" className="boton-chip" aria-expanded={ejemplos} aria-haspopup="menu" onClick={() => setEjemplos((v) => !v)}>
                <Lightbulb size={14} aria-hidden="true" />
                Ideas de ejemplo
              </button>
              {ejemplos && (
                <ul className="menu" role="menu">
                  {config.demoIdeas.map((e) => (
                    <li key={e.id} role="none">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIdea(e.rawIdea);
                          setTituloEjemplo(e.title);
                          setEjemplos(false);
                        }}
                      >
                        {e.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <span className="espaciador" />
          <button type="submit" className="boton boton-negro" disabled={enviando || idea.trim() === ''}>
            {enviando ? 'Empezando…' : 'Empezar Discovery'}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </form>
      {enDemo && (
        <p className="ayuda centrado">
          En modo demo los agentes responden con ejemplos guardados: con una idea propia, la respuesta no le va a corresponder.
        </p>
      )}
      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
    </section>
  );
}

/** Agrega los enlaces de uno en uno; uno que no se pueda leer no detiene a los demás. */
async function addAllLinks(projectId: string, enlaces: string[]): Promise<string[]> {
  const errores: string[] = [];
  for (const url of enlaces) {
    try {
      await api.addLink(projectId, url);
    } catch (cause) {
      errores.push(`${url}: ${cause instanceof ApiError ? cause.message : 'no se pudo leer.'}`);
    }
  }
  return errores;
}
