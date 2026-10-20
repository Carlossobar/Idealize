import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import type { ProjectSummary } from '@idealize/schemas';
import { ApiError, api } from '../api/client';
import { useAuthState } from '../auth/AuthContext';
import { STAGE_LABEL } from '../stages';

/** Mis proyectos (ID-39): solo aquellos donde participo, nunca "todos". */
export function ProjectsPage() {
  const [proyectos, setProyectos] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creando, setCreando] = useState(false);

  useEffect(() => {
    api
      .projects()
      .then((r) => setProyectos(r.projects))
      .catch((cause: unknown) =>
        setError(cause instanceof ApiError ? cause.message : 'No se pudieron cargar los proyectos.'),
      );
  }, []);

  return (
    <section>
      <div className="titulo-seccion">
        <h1>Mis proyectos</h1>
        {proyectos && proyectos.length > 0 && !creando && (
          <button type="button" className="boton" onClick={() => setCreando(true)}>
            Nuevo proyecto
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
      {proyectos === null && !error && <p className="cargando">Cargando proyectos…</p>}

      {(creando || proyectos?.length === 0) && (
        <NewProjectForm
          vacio={proyectos?.length === 0}
          onCancel={proyectos && proyectos.length > 0 ? () => setCreando(false) : undefined}
        />
      )}

      {proyectos && proyectos.length > 0 && (
        <ul className="lista-proyectos">
          {proyectos.map((p) => (
            <li key={p.id}>
              <Link to={`/proyectos/${p.id}`} className="tarjeta tarjeta-proyecto">
                <h2>{p.title}</h2>
                <p className="idea">{p.rawIdea}</p>
                <span className="etiqueta">Etapa: {STAGE_LABEL[p.currentStage]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NewProjectForm({ vacio, onCancel }: { vacio: boolean; onCancel: (() => void) | undefined }) {
  const { config } = useAuthState();
  const navigate = useNavigate();
  const [titulo, setTitulo] = useState('');
  const [idea, setIdea] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const usarEjemplo = (id: string) => {
    const ejemplo = config.demoIdeas.find((e) => e.id === id);
    if (!ejemplo) return;
    setTitulo(ejemplo.title);
    setIdea(ejemplo.rawIdea);
  };

  const crear = async (evento: FormEvent) => {
    evento.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const proyecto = await api.createProject({ title: titulo, rawIdea: idea });
      navigate(`/proyectos/${proyecto.id}`);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo crear el proyecto.');
      setEnviando(false);
    }
  };

  return (
    <form className="tarjeta formulario" onSubmit={crear}>
      {vacio ? (
        <>
          <h2>Empieza con tu primera idea</h2>
          <p className="bajada">
            Escríbela como se la contarías a alguien: qué duele hoy, a quién, y qué te gustaría que pasara.
          </p>
        </>
      ) : (
        <h2>Nuevo proyecto</h2>
      )}

      {config.llm.mode === 'demo' && config.demoIdeas.length > 0 && (
        <label>
          Idea de ejemplo
          <select defaultValue="" onChange={(e) => usarEjemplo(e.target.value)}>
            <option value="" disabled>
              Elige una para probar el modo demo…
            </option>
            {config.demoIdeas.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
          <small className="ayuda">
            En modo demo los agentes responden con ejemplos guardados: con una idea propia, la respuesta no le
            va a corresponder.
          </small>
        </label>
      )}

      <label>
        Título
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)} required maxLength={200} />
      </label>
      <label>
        La idea
        <textarea value={idea} onChange={(e) => setIdea(e.target.value)} required rows={6} />
      </label>
      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
      <div className="acciones">
        {onCancel && (
          <button type="button" className="boton boton-secundario" onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button type="submit" className="boton" disabled={enviando}>
          {enviando ? 'Creando…' : 'Crear proyecto'}
        </button>
      </div>
    </form>
  );
}
