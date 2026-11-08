import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { ProjectSource, SourceInsight } from '@idealize/schemas';
import { ExternalLink, FileText, Link2, Paperclip, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { ApiError, api, type SourcesState } from '../api/client';
import { CitationChip } from './Citations';
import { ACCEPTED, uploadAll } from './DocumentsPanel';

const SECCIONES: { key: 'definition' | 'architecture' | 'visualStyle' | 'tensions'; titulo: string; ayuda: string }[] = [
  { key: 'definition', titulo: 'Definición', ayuda: 'Para el problema, los usuarios y el alcance.' },
  { key: 'architecture', titulo: 'Arquitectura', ayuda: 'Restricciones técnicas que lee A5.' },
  { key: 'visualStyle', titulo: 'Estilo visual', ayuda: 'Referencias de diseño que lee A4.' },
  { key: 'tensions', titulo: 'Tensiones', ayuda: 'Donde las fuentes no coinciden.' },
];

export interface SourcesPanelProps {
  projectId: string;
  canEdit: boolean;
  /** Fuente a resaltar, al llegar desde una cita `[n]`. */
  highlight: number | null;
  state: SourcesState | null;
  reload(): Promise<void>;
}

/**
 * Fuentes del proyecto (estilo cuaderno de investigación): documentos y
 * enlaces numerados, y el brief que S1 escribe con ellos, con cada idea citada.
 */
export function SourcesPanel({ projectId, canEdit, highlight, state, reload }: SourcesPanelProps) {
  const [url, setUrl] = useState('');
  const [ocupado, setOcupado] = useState<'enlace' | 'archivo' | 'brief' | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const filaRef = useRef<Map<number, HTMLLIElement>>(new Map());

  useEffect(() => {
    if (highlight !== null) filaRef.current.get(highlight)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [highlight, state]);

  const conEsfuerzo = async (tipo: NonNullable<typeof ocupado>, trabajo: () => Promise<string[] | void>) => {
    setOcupado(tipo);
    setErrores([]);
    try {
      const fallos = await trabajo();
      if (fallos && fallos.length > 0) setErrores(fallos);
      await reload();
    } catch (cause) {
      setErrores([cause instanceof ApiError ? cause.message : 'No se pudo completar la acción.']);
    } finally {
      setOcupado(null);
    }
  };

  const agregarEnlace = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim() === '') return;
    void conEsfuerzo('enlace', async () => {
      await api.addLink(projectId, url.trim());
      setUrl('');
    });
  };

  const subir = (e: ChangeEvent<HTMLInputElement>) => {
    const archivos = [...(e.target.files ?? [])];
    e.target.value = '';
    if (archivos.length > 0) void conEsfuerzo('archivo', () => uploadAll(projectId, archivos));
  };

  const quitar = (fuente: ProjectSource) =>
    void conEsfuerzo('archivo', async () => {
      await (fuente.kind === 'link' ? api.deleteLink(projectId, fuente.id) : api.deleteDocument(projectId, fuente.id));
    });

  const escribirBrief = () => void conEsfuerzo('brief', async () => void (await api.writeBrief(projectId)));

  if (state === null) return <p className="cargando">Cargando las fuentes…</p>;

  const { sources, brief, briefStale } = state;
  // Las citas del brief se resuelven contra las fuentes que leyó al escribirse.
  const fuentesDelBrief = new Map((brief?.sources ?? sources).map((s) => [s.n, s]));
  const citas = (idea: SourceInsight) =>
    idea.sources.map((n) => <CitationChip key={n} n={n} title={fuentesDelBrief.get(n)?.name ?? `Fuente ${n}`} />);

  return (
    <div className="fuentes">
      <section className="fuentes-brief" aria-labelledby="brief-titulo">
        <header className="fuentes-cabecera">
          <h2 id="brief-titulo">
            <Sparkles size={16} aria-hidden="true" /> Brief de fuentes
          </h2>
          {canEdit && sources.length > 0 && (
            <button type="button" className="boton boton-secundario boton-chico" onClick={escribirBrief} disabled={ocupado !== null}>
              <RefreshCw size={14} aria-hidden="true" className={ocupado === 'brief' ? 'girando' : undefined} />
              {ocupado === 'brief' ? 'Leyendo las fuentes…' : brief ? 'Actualizar brief' : 'Escribir brief'}
            </button>
          )}
        </header>

        {brief === null ? (
          <p className="ayuda">
            {sources.length === 0
              ? 'Agrega documentos o enlaces de referencia: el brief rescata de ellos ideas de definición, arquitectura y estilo visual, cada una citada.'
              : 'Todavía no hay brief. Escríbelo para que los agentes lean lo que dicen tus fuentes, ordenado y citado.'}
          </p>
        ) : (
          <>
            {briefStale && (
              <p className="aviso aviso-info" role="status">
                Las fuentes cambiaron desde la versión {brief.version} del brief. Actualízalo para que los agentes lean lo nuevo.
              </p>
            )}
            <p className="fuentes-resumen">{brief.content.summary}</p>
            {SECCIONES.map(({ key, titulo, ayuda }) =>
              brief.content[key].length === 0 ? null : (
                <section key={key} className={`brief-seccion brief-${key}`}>
                  <h3 className="rotulo" title={ayuda}>
                    {titulo}
                  </h3>
                  <ul>
                    {brief.content[key].map((idea) => (
                      <li key={idea.text}>
                        {idea.text} <span className="citas">{citas(idea)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ),
            )}
            <p className="ayuda">
              Versión {brief.version} · {new Date(brief.generatedAt).toLocaleString('es-CL')}
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="fuentes-titulo">
        <h2 id="fuentes-titulo" className="fuentes-subtitulo">
          Fuentes <span className="etiqueta">{sources.length}</span>
        </h2>
        <ol className="fuentes-lista">
          {sources.map((s) => (
            <li
              key={s.id}
              ref={(el) => {
                if (el) filaRef.current.set(s.n, el);
                else filaRef.current.delete(s.n);
              }}
              className={`fuente${highlight === s.n ? ' fuente-resaltada' : ''}`}
            >
              <span className="cita" aria-hidden="true">
                {s.n}
              </span>
              {s.kind === 'link' ? <Link2 size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
              <span className="fuente-nombre">
                <span className="truncar">{s.name}</span>
                {s.url && (
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="fuente-url truncar">
                    {new URL(s.url).hostname} <ExternalLink size={11} aria-hidden="true" />
                  </a>
                )}
              </span>
              {canEdit && (
                <button type="button" className="boton-icono" onClick={() => quitar(s)} disabled={ocupado !== null} aria-label={`Quitar ${s.name}`}>
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ol>

        {canEdit && (
          <div className="fuentes-agregar">
            <form onSubmit={agregarEnlace} className="fuentes-enlace">
              <Link2 size={14} aria-hidden="true" />
              <input
                type="text"
                inputMode="url"
                aria-label="Enlace de referencia"
                placeholder="Pega un enlace: un sitio de referencia, una guía de marca, un artículo…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={ocupado !== null}
              />
              <button type="submit" className="boton boton-negro boton-chico" disabled={ocupado !== null || url.trim() === ''}>
                <Plus size={14} aria-hidden="true" /> {ocupado === 'enlace' ? 'Leyendo…' : 'Agregar'}
              </button>
            </form>
            <label className="boton boton-secundario boton-chico subir">
              <Paperclip size={14} aria-hidden="true" /> {ocupado === 'archivo' ? 'Subiendo…' : 'Subir documentos'}
              <input type="file" accept={ACCEPTED} multiple hidden onChange={subir} disabled={ocupado !== null} />
            </label>
            <small className="ayuda">PDF, Word, Markdown o texto, hasta 10 MB. Los enlaces se leen al agregarlos.</small>
          </div>
        )}
        {errores.length > 0 && (
          <ul role="alert" className="aviso aviso-error">
            {errores.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
