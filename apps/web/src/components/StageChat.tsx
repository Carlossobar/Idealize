import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { StageId } from '@idealize/schemas';
import { ArrowUp, Check, Copy, CornerDownRight, Paperclip, Wand2 } from 'lucide-react';
import { ApiError, api, type CopilotMessage, type CopilotSuggestion, type PendingGate } from '../api/client';
import { STAGE_LABEL } from '../stages';
import { RichText } from './Citations';
import { Chispa } from './Logo';

/** Tres preguntas de partida por etapa. Las respuestas suman las suyas. */
export const STARTER_QUESTIONS: Record<StageId, string[]> = {
  'problem-definition': ['¿El problema está bien acotado para un MVP?', '¿Qué métrica de éxito falta?', '¿Qué supuesto es el más riesgoso?'],
  'target-users': ['¿Falta algún tipo de usuario?', '¿Qué persona debería ser la principal?', '¿Qué rol necesita permisos especiales?'],
  'mvp-scope': ['¿Qué puedo sacar del MVP sin perder valor?', '¿El recorrido cubre el caso feliz completo?', '¿Qué requisito es el más riesgoso?'],
  'data-model': ['¿Qué pasa si borro un registro con dependencias?', '¿Me falta alguna tabla para el recorrido?', '¿Qué índices conviene agregar?'],
  'api-design': ['¿Falta algún endpoint para el recorrido?', '¿Están bien declarados los errores?', '¿Quién puede llamar a cada endpoint?'],
  'frontend-design': ['¿Falta alguna pantalla del recorrido?', '¿Respeta el estilo visual de mis fuentes?', '¿Qué pantalla es la más compleja de construir?'],
  architecture: ['¿Por qué esta arquitectura y no un monolito?', '¿Calza con lo que dicen mis fuentes?', '¿Qué cambia si crecemos diez veces?'],
  'final-review': ['¿Los documentos están autocontenidos?', '¿Qué le falta a la especificación?', '¿Cómo se la paso a otra IA?'],
};

const GENERALES = ['¿En qué etapa estamos y qué sigue?', '¿Qué decisiones me tocan a mí?', '¿Qué dicen mis fuentes de la idea?'];

const KIND_LABEL: Record<CopilotSuggestion['kind'], string> = { cambio: 'Sugerencia', riesgo: 'Riesgo', pregunta: 'Pregunta abierta' };

export interface StageChatProps {
  projectId: string;
  /** Etapa que la persona está mirando: la conversación es la de esa etapa. */
  stage: StageId | null;
  /** Agente responsable de la etapa, p. ej. "A1 Discovery". */
  agent: string | null;
  gate: PendingGate | null;
  canEdit: boolean;
  /** Devuelve la etapa al agente con el cambio sugerido. */
  onRequestChange(note: string): Promise<void>;
  /** Una cita `[n]` de una respuesta: abre la fuente en la columna de fuentes. */
  onCite(n: number): void;
  /** El clip del compositor: lleva a agregar fuentes. */
  onAttach(): void;
  sourceCount: number;
  /**
   * El trabajo del agente en esta etapa, dentro del hilo: la propuesta a
   * revisar, el documento aprobado o el avance mientras trabaja.
   */
  work?: ReactNode;
  /** Cambia cuando llega trabajo nuevo (otra propuesta, otra etapa): el hilo vuelve a él. */
  workKey?: string;
  /** Estado de la corrida en esta etapa —sin corrida, bloqueantes—, al final del hilo. */
  status?: ReactNode;
  /** Dónde se monta la decisión del gate, justo arriba del compositor. */
  decisionRef?: (el: HTMLDivElement | null) => void;
}

/**
 * El chat de cada etapa: lo principal de la página. Todo el trabajo de la
 * etapa pasa acá: el agente presenta su propuesta en el hilo, se conversa con
 * el Copiloto sobre ella y se decide el gate justo arriba del compositor. Al
 * lado quedan solo los documentos y las fuentes del proyecto.
 *
 * El Copiloto sugiere, pero no decide: un cambio solo llega al agente si la
 * persona lo pide.
 */
export function StageChat({
  projectId,
  stage,
  agent,
  gate,
  canEdit,
  onRequestChange,
  onCite,
  onAttach,
  sourceCount,
  work,
  workKey,
  status,
  decisionRef,
}: StageChatProps) {
  const [mensajes, setMensajes] = useState<CopilotMessage[] | null>(null);
  const [texto, setTexto] = useState('');
  const [pendiente, setPendiente] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [descartadas, setDescartadas] = useState<Set<string>>(() => new Set());
  const [pedidas, setPedidas] = useState<Set<string>>(() => new Set());
  const finRef = useRef<HTMLDivElement>(null);
  const trabajoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMensajes(null);
    api
      .copilot(projectId)
      .then((r) => setMensajes(r.messages))
      .catch(() => {
        setMensajes([]);
        setError('No se pudo cargar la conversación.');
      });
  }, [projectId]);

  const delaEtapa = (mensajes ?? []).filter((m) => m.stage === stage);

  // Lo nuevo de la conversación se sigue desde abajo; trabajo nuevo del
  // agente se muestra desde su inicio, para leerlo entero.
  useEffect(() => {
    finRef.current?.scrollIntoView?.({ block: 'end' });
  }, [delaEtapa.length, pendiente]);
  useEffect(() => {
    (trabajoRef.current ?? finRef.current)?.scrollIntoView?.({ block: trabajoRef.current ? 'start' : 'end' });
  }, [workKey, stage]);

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

  const ultima = [...delaEtapa].reverse().find((m) => m.role === 'assistant');
  const sugeridas = [...new Set([...(ultima?.followUps ?? []), ...(stage ? STARTER_QUESTIONS[stage] : GENERALES)])].slice(0, 3);
  const gateAbierto = gate?.type === 'approve-stage' ? gate.stage : null;
  const nombreEtapa = stage ? STAGE_LABEL[stage] : 'el proyecto';

  return (
    <section className="chat" aria-label={`Conversación sobre ${nombreEtapa}`}>
      <div className="chat-hilo" aria-live="polite">
        <div className="respuesta chat-intro">
          <span className="respuesta-avatar" aria-hidden="true">
            <Chispa size={12} color="#fff" />
          </span>
          <div className="respuesta-cuerpo">
            <p className="rotulo">{agent ? `${agent} · ${nombreEtapa}` : 'Copiloto'}</p>
            <p>
              {stage
                ? `Esta es la conversación de ${nombreEtapa}. Aquí te presento la propuesta: pregúntame lo que quieras sobre ella, pide cambios y decide abajo.`
                : 'Pregúntame por el proyecto. Leo lo aprobado, lo que está en revisión y tus fuentes.'}
            </p>
          </div>
        </div>

        {work && (
          <div ref={trabajoRef} className="chat-trabajo">
            {work}
          </div>
        )}
        {mensajes === null && <p className="cargando">Cargando la conversación…</p>}
        {delaEtapa.map((m) =>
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
                <RichText content={m.content} onCite={onCite} />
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

        {status}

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

      <footer className="chat-pie">
        <div ref={decisionRef} className="chat-decision" />
        {sugeridas.length > 0 && (
          <ul className="preguntas-sugeridas en-fila" aria-label="Preguntas sugeridas">
            {sugeridas.map((q) => (
              <li key={q}>
                <button type="button" onClick={() => void enviar(q)} disabled={pendiente !== null}>
                  <CornerDownRight size={14} aria-hidden="true" />
                  {q}
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="aviso aviso-error">
            {error}
          </p>
        )}
        <form
          className="copiloto-entrada chat-entrada"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void enviar(texto);
          }}
        >
          <textarea
            aria-label="Mensaje para el Copiloto"
            placeholder={`Pregunta sobre ${nombreEtapa} o pide un cambio…`}
            rows={1}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={alTeclear}
          />
          <div className="chat-entrada-acciones">
            <button type="button" className="boton-chip" onClick={onAttach} title="Documentos y enlaces de referencia">
              <Paperclip size={14} aria-hidden="true" />
              Fuentes{sourceCount > 0 ? ` (${sourceCount})` : ''}
            </button>
            <span className="espaciador" />
            <button type="submit" className="boton-enviar" aria-label="Enviar" disabled={pendiente !== null || texto.trim() === ''}>
              <ArrowUp size={16} />
            </button>
          </div>
        </form>
        <p className="copiloto-aviso">El Copiloto sugiere; los cambios solo se aplican si tú los apruebas.</p>
      </footer>
    </section>
  );
}

/** Mensaje del sistema dentro del hilo: lo que hace el agente o espera la etapa. */
export function ChatNote({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'ok' | 'error' }) {
  return (
    <div className={`respuesta chat-nota chat-nota-${tone}`}>
      <span className="respuesta-avatar" aria-hidden="true">
        <Chispa size={12} color="#fff" />
      </span>
      <div className="respuesta-cuerpo">{children}</div>
    </div>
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
