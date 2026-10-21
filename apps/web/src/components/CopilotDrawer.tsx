import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { StageId } from '@idealize/schemas';
import { ArrowUp, Check, Copy, CornerDownRight, FileText, Layers, Table2, Wand2, X } from 'lucide-react';
import { ApiError, api, type CopilotMessage, type CopilotSuggestion, type PendingGate } from '../api/client';
import { STAGE_LABEL } from '../stages';
import { Chispa } from './Logo';

/** Tres preguntas de partida por etapa. Las respuestas del Copiloto suman las suyas. */
export const STARTER_QUESTIONS: Record<StageId, string[]> = {
  'problem-definition': ['¿El problema está bien acotado para un MVP?', '¿Qué métrica de éxito falta?', '¿Qué supuesto es el más riesgoso?'],
  'target-users': ['¿Falta algún tipo de usuario?', '¿Qué persona debería ser la principal?', '¿Qué rol necesita permisos especiales?'],
  'mvp-scope': ['¿Qué puedo sacar del MVP sin perder valor?', '¿El recorrido cubre el caso feliz completo?', '¿Qué requisito es el más riesgoso?'],
  'data-model': ['¿Qué pasa si borro un registro con dependencias?', '¿Me falta alguna tabla para el recorrido?', '¿Qué índices conviene agregar?'],
  'api-design': ['¿Falta algún endpoint para el recorrido?', '¿Están bien declarados los errores?', '¿Quién puede llamar a cada endpoint?'],
  'frontend-design': ['¿Falta alguna pantalla del recorrido?', '¿Cómo se ve esto en móvil?', '¿Qué pantalla es la más compleja de construir?'],
  architecture: ['¿Por qué esta arquitectura y no un monolito?', '¿Cuánto costaría al mes?', '¿Qué cambia si crecemos diez veces?'],
  'final-review': ['¿Los documentos están autocontenidos?', '¿Qué le falta a la especificación?', '¿Cómo se la paso a otra IA?'],
};

const GENERALES = ['¿En qué etapa estamos y qué sigue?', '¿Qué decisiones me tocan a mí?', '¿Qué riesgos ves en el proyecto?'];

const KIND_LABEL: Record<CopilotSuggestion['kind'], string> = { cambio: 'Sugerencia', riesgo: 'Riesgo', pregunta: 'Pregunta abierta' };

export interface CopilotDrawerProps {
  projectId: string;
  open: boolean;
  onClose(): void;
  /** Etapa que la persona está mirando: el Copiloto responde sobre ella. */
  stage: StageId | null;
  gate: PendingGate | null;
  canEdit: boolean;
  /** Devuelve la etapa al agente con el cambio que sugirió el Copiloto. */
  onRequestChange(note: string): Promise<void>;
  tables: number | null;
  documents: number | null;
}

/**
 * Copiloto (desktop-08): un chat sobre el proyecto y la etapa actual. Sugiere,
 * pero no decide: un cambio solo llega al agente si la persona lo pide.
 */
export function CopilotDrawer({ projectId, open, onClose, stage, gate, canEdit, onRequestChange, tables, documents }: CopilotDrawerProps) {
  const [mensajes, setMensajes] = useState<CopilotMessage[] | null>(null);
  const [texto, setTexto] = useState('');
  const [pendiente, setPendiente] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [descartadas, setDescartadas] = useState<Set<string>>(() => new Set());
  const [pedidas, setPedidas] = useState<Set<string>>(() => new Set());
  const entradaRef = useRef<HTMLTextAreaElement>(null);
  const finRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || mensajes !== null) return;
    api
      .copilot(projectId)
      .then((r) => setMensajes(r.messages))
      .catch(() => {
        setMensajes([]);
        setError('No se pudo cargar la conversación.');
      });
  }, [open, mensajes, projectId]);

  useEffect(() => {
    if (open) entradaRef.current?.focus();
  }, [open]);

  useEffect(() => {
    finRef.current?.scrollIntoView?.({ block: 'end' });
  }, [mensajes, pendiente]);

  if (!open) return null;

  const enviar = async (pregunta: string) => {
    const limpia = pregunta.trim();
    if (limpia === '' || pendiente !== null) return;
    setPendiente(limpia);
    setTexto('');
    setError(null);
    try {
      const { question, reply } = await api.askCopilot(projectId, { message: limpia, stage });
      setMensajes((m) => [...(m ?? []), question, reply]);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'El Copiloto no respondió.');
      // La pregunta no se pierde: vuelve a la caja para reintentar.
      setTexto(limpia);
    } finally {
      setPendiente(null);
    }
  };

  const alTeclear = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void enviar(texto);
    }
  };

  const ultima = [...(mensajes ?? [])].reverse().find((m) => m.role === 'assistant');
  const sugeridas = [...new Set([...(ultima?.followUps ?? []), ...(stage ? STARTER_QUESTIONS[stage] : GENERALES)])].slice(0, 4);
  const gateAbierto = gate?.type === 'approve-stage' ? gate.stage : null;

  return (
    <aside
      className="copiloto"
      role="dialog"
      aria-modal="false"
      aria-labelledby="copiloto-titulo"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <header className="copiloto-cabecera">
        <span className="copiloto-icono" aria-hidden="true">
          <Chispa size={16} color="#fff" />
        </span>
        <div className="copiloto-titulos">
          <h2 id="copiloto-titulo">Copiloto</h2>
          <p className="ayuda">Conoce tu proyecto y la etapa actual</p>
        </div>
        <button type="button" className="boton-icono" onClick={onClose} aria-label="Cerrar el Copiloto">
          <X size={18} />
        </button>
        <ul className="copiloto-contexto" aria-label="Contexto del Copiloto">
          <li>
            <Layers size={12} aria-hidden="true" /> Etapa: {stage ? STAGE_LABEL[stage] : 'general'}
          </li>
          {tables !== null && (
            <li>
              <Table2 size={12} aria-hidden="true" /> {tables} tabla{tables === 1 ? '' : 's'}
            </li>
          )}
          {documents !== null && (
            <li>
              <FileText size={12} aria-hidden="true" /> {documents} documento{documents === 1 ? '' : 's'}
            </li>
          )}
        </ul>
      </header>

      <div className="copiloto-mensajes" aria-live="polite">
        {mensajes === null && <p className="cargando">Cargando la conversación…</p>}
        {mensajes?.length === 0 && pendiente === null && (
          <div className="copiloto-vacio">
            <Chispa size={28} color="var(--accent)" />
            <p>Pregúntame por el proyecto, por esta etapa o pídeme una sugerencia. Leo lo que ya aprobaste y lo que está en revisión.</p>
          </div>
        )}
        {mensajes?.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="burbuja burbuja-usuario">
              {m.content}
            </div>
          ) : (
            <div key={m.id} className="respuesta">
              <span className="respuesta-avatar" aria-hidden="true">
                <Chispa size={12} color="#fff" />
              </span>
              <div className="respuesta-cuerpo">
                <Texto contenido={m.content} />
                {m.suggestion && !descartadas.has(m.id) && (
                  <SuggestionCard
                    suggestion={m.suggestion}
                    puedePedir={canEdit && m.suggestion.changeRequest !== null && gateAbierto !== null && gateAbierto === m.stage}
                    pedida={pedidas.has(m.id)}
                    onPedir={async () => {
                      await onRequestChange(m.suggestion!.changeRequest!);
                      setPedidas((s) => new Set(s).add(m.id));
                    }}
                    onDescartar={() => setDescartadas((s) => new Set(s).add(m.id))}
                  />
                )}
                <div className="respuesta-acciones">
                  <CopyButton text={m.content} />
                </div>
              </div>
            </div>
          ),
        )}
        {pendiente !== null && (
          <>
            <div className="burbuja burbuja-usuario">{pendiente}</div>
            <div className="respuesta" role="status">
              <span className="respuesta-avatar" aria-hidden="true">
                <Chispa size={12} color="#fff" />
              </span>
              <span className="pensando">
                pensando<span className="puntos" aria-hidden="true" />
              </span>
            </div>
          </>
        )}
        <div ref={finRef} />
      </div>

      <footer className="copiloto-pie">
        {sugeridas.length > 0 && (
          <section aria-labelledby="preguntas-etapa">
            <h3 id="preguntas-etapa" className="rotulo">
              Preguntas para esta etapa
            </h3>
            <ul className="preguntas-sugeridas">
              {sugeridas.map((q) => (
                <li key={q}>
                  <button type="button" onClick={() => void enviar(q)} disabled={pendiente !== null}>
                    <CornerDownRight size={14} aria-hidden="true" />
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {error && (
          <p role="alert" className="aviso aviso-error">
            {error}
          </p>
        )}
        <form
          className="copiloto-entrada"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void enviar(texto);
          }}
        >
          <textarea
            ref={entradaRef}
            aria-label="Pregunta para el Copiloto"
            placeholder="Pregunta o pide una sugerencia…"
            rows={2}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={alTeclear}
          />
          <button type="submit" className="boton-enviar" aria-label="Enviar" disabled={pendiente !== null || texto.trim() === ''}>
            <ArrowUp size={16} />
          </button>
        </form>
        <p className="copiloto-aviso">El copiloto sugiere; los cambios solo se aplican si tú los apruebas.</p>
      </footer>
    </aside>
  );
}

function SuggestionCard({
  suggestion,
  puedePedir,
  pedida,
  onPedir,
  onDescartar,
}: {
  suggestion: CopilotSuggestion;
  puedePedir: boolean;
  pedida: boolean;
  onPedir(): Promise<void>;
  onDescartar(): void;
}) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className={`sugerencia sugerencia-${suggestion.kind}`} aria-label={`${KIND_LABEL[suggestion.kind]}: ${suggestion.title}`}>
      <p className="rotulo sugerencia-tipo">
        <Wand2 size={12} aria-hidden="true" /> {KIND_LABEL[suggestion.kind]}
      </p>
      <div className="sugerencia-cuerpo">
        <strong>{suggestion.title}</strong>
        <p>{suggestion.detail}</p>
      </div>
      {pedida ? (
        <p className="texto-ok estado-linea">
          <Check size={14} aria-hidden="true" /> Se lo pediste al agente: rehará la etapa con este cambio.
        </p>
      ) : (
        <div className="sugerencia-acciones">
          {puedePedir && (
            <button
              type="button"
              className="boton boton-negro boton-chico"
              disabled={enviando}
              onClick={async () => {
                setEnviando(true);
                setError(null);
                try {
                  await onPedir();
                } catch (cause) {
                  setError(cause instanceof ApiError ? cause.message : 'No se pudo pedir el cambio.');
                } finally {
                  setEnviando(false);
                }
              }}
            >
              <Check size={14} aria-hidden="true" /> Pedir este cambio
            </button>
          )}
          <button type="button" className="boton boton-secundario boton-chico" onClick={onDescartar}>
            Descartar
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
    </section>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <button
      type="button"
      className="boton-icono"
      aria-label={copiado ? 'Copiado' : 'Copiar respuesta'}
      title={copiado ? 'Copiado' : 'Copiar'}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopiado(true);
          setTimeout(() => setCopiado(false), 1500);
        });
      }}
    >
      {copiado ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

/** Párrafos y `código` en línea: lo justo para leer bien una respuesta sin un parser de Markdown. */
function Texto({ contenido }: { contenido: string }) {
  return (
    <>
      {contenido.split(/\n{2,}/).map((parrafo, i) => (
        <p key={i}>{enLinea(parrafo)}</p>
      ))}
    </>
  );
}

function enLinea(texto: string): ReactNode[] {
  return texto.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((parte, i) =>
    parte.startsWith('`') && parte.endsWith('`') && parte.length > 2 ? (
      <code key={i}>{parte.slice(1, -1)}</code>
    ) : parte.startsWith('**') && parte.endsWith('**') && parte.length > 4 ? (
      <strong key={i}>{parte.slice(2, -2)}</strong>
    ) : (
      parte
    ),
  );
}
