import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { StageId } from '@idealize/schemas';
import { ArrowUp, Check, Copy, CornerDownRight, Paperclip, Wand2 } from 'lucide-react';
import { ApiError, api, type CopilotMessage, type CopilotSuggestion, type PendingGate } from '../api/client';
import { STAGE_LABEL } from '../stages';
import type { ComposerOverride } from './BlockerFacilitator';
import { Markdown } from './Markdown';
import { Chispa } from './Logo';
import { onAskCopilot } from './views/api-events';

/** Tres preguntas de partida por etapa. Las respuestas suman las suyas. */
export const STARTER_QUESTIONS: Record<StageId, string[]> = {
  'problem-definition': ['¿El problema está bien acotado para un MVP?', '¿Qué métrica de éxito falta?', '¿Qué supuesto es el más riesgoso?'],
  'target-users': ['¿Falta algún tipo de usuario?', '¿Qué persona debería ser la principal?', '¿Qué rol necesita permisos especiales?'],
  'mvp-scope': ['¿Qué puedo sacar del MVP sin perder valor?', '¿El recorrido cubre el caso feliz completo?', '¿Qué requisito es el más riesgoso?'],
  'data-model': ['¿Qué pasa si borro un registro con dependencias?', '¿Me falta alguna tabla para el recorrido?', '¿Qué índices conviene agregar?'],
  'api-design': ['¿Falta algún endpoint para el recorrido?', '¿Están bien declarados los errores?', '¿Quién puede llamar a cada endpoint?'],
  'frontend-design': ['¿Falta alguna pantalla del recorrido?', '¿Respeta el estilo visual de mis fuentes?', '¿Qué pantalla es la más compleja de construir?'],
  architecture: ['¿Por qué esta arquitectura y no un monolito?', '¿Calza con lo que dicen mis fuentes?', '¿Qué cambia si crecemos diez veces?'],
  'unit-tests': ['¿Qué regla de negocio queda sin probar?', '¿Faltan casos límite en algún caso?', '¿Qué conviene simular en estas pruebas?'],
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
  /**
   * Desde cuándo está ese trabajo. El hilo es cronológico: lo conversado
   * antes queda arriba del trabajo y lo posterior, debajo. Sin fecha, el
   * trabajo va al final.
   */
  workSince?: string | null;
  /** Estado de la corrida en esta etapa —sin corrida, bloqueantes—, al final del hilo. */
  status?: ReactNode;
  /** Dónde se monta la decisión del gate, justo arriba del compositor. */
  decisionRef?: (el: HTMLDivElement | null) => void;
  /**
   * Mientras hay preguntas bloqueantes, lo que se escribe responde al
   * facilitador en vez de ir al Copiloto.
   */
  composer?: ComposerOverride | null;
  /** Nombre de cada autor por id, para firmar los mensajes de las personas. */
  authors?: Record<string, string>;
  /** Nombre de quien está usando el chat. */
  userName?: string;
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
  workSince = null,
  status,
  decisionRef,
  composer = null,
  authors = {},
  userName = 'Tú',
}: StageChatProps) {
  const [mensajes, setMensajes] = useState<CopilotMessage[] | null>(null);
  const [texto, setTexto] = useState('');
  const [pendiente, setPendiente] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [descartadas, setDescartadas] = useState<Set<string>>(() => new Set());
  const [pedidas, setPedidas] = useState<Set<string>>(() => new Set());
  const finRef = useRef<HTMLDivElement>(null);
  const trabajoRef = useRef<HTMLDivElement>(null);
  const hiloRef = useRef<HTMLDivElement>(null);
  const cajaRef = useRef<HTMLTextAreaElement>(null);
  /** Pregunta que queda arriba del hilo mientras se lee su respuesta. */
  const [ancla, setAncla] = useState<string | null>(null);
  /** Espacio al final del hilo para que la pregunta pueda subir hasta arriba. */
  const [relleno, setRelleno] = useState(0);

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

  // "Preguntar al Copiloto" desde una vista del hilo deja la pregunta empezada.
  const conFacilitador = composer !== null;
  useEffect(() => {
    if (conFacilitador) return;
    return onAskCopilot((inicio) => {
      setTexto(inicio);
      const caja = cajaRef.current;
      if (!caja) return;
      caja.focus();
      caja.setSelectionRange(inicio.length, inicio.length);
    });
  }, [conFacilitador]);

  const delaEtapa = (mensajes ?? []).filter((m) => m.stage === stage);

  // Al abrir la conversación se ve lo último; trabajo nuevo del agente se
  // muestra desde su inicio, para leerlo entero.
  const cargada = mensajes !== null;
  useEffect(() => {
    if (cargada) finRef.current?.scrollIntoView?.({ block: 'end' });
  }, [cargada]);
  useEffect(() => {
    setAncla(null);
    setRelleno(0);
    (trabajoRef.current ?? finRef.current)?.scrollIntoView?.({ block: trabajoRef.current ? 'start' : 'end' });
  }, [workKey, stage]);

  // Como en ChatGPT: la pregunta enviada sube desde la caja de texto hasta
  // arriba del hilo y la respuesta se escribe debajo, leyéndose desde su
  // inicio. El relleno final da el espacio para que pueda subir.
  useLayoutEffect(() => {
    const hilo = hiloRef.current;
    const selector = pendiente !== null ? '[data-pregunta-pendiente]' : ancla ? `[data-mensaje="${CSS.escape(ancla)}"]` : null;
    const pregunta = selector ? hilo?.querySelector<HTMLElement>(selector) : null;
    if (!hilo || !pregunta || !finRef.current) return;
    const margen = 16;
    const debajo = finRef.current.offsetTop - pregunta.offsetTop;
    setRelleno(Math.max(0, hilo.clientHeight - debajo - margen));
    requestAnimationFrame(() => hilo.scrollTo?.({ top: pregunta.offsetTop - margen, behavior: 'smooth' }));
  }, [pendiente, ancla]);

  const enviar = async (pregunta: string) => {
    const limpia = pregunta.trim();
    if (limpia === '' || pendiente !== null) return;
    if (composer) {
      composer.onSubmit(limpia);
      setTexto('');
      return;
    }
    setPendiente(limpia);
    setTexto('');
    setError(null);
    try {
      const { question, reply } = await api.askCopilot(projectId, { message: limpia, stage });
      setMensajes((m) => [...(m ?? []), question, reply]);
      setAncla(question.id);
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

  const renderMensaje = (m: CopilotMessage) =>
    m.role === 'user' ? (
      <div key={m.id} className="mensaje-usuario" data-mensaje={m.id}>
        <Firma nombre={(m.authorId && authors[m.authorId]) || 'Alguien del equipo'} at={m.createdAt} />
        <div className="burbuja burbuja-usuario">{m.content}</div>
      </div>
    ) : (
      <div key={m.id} className="respuesta">
        <span className="respuesta-avatar" aria-hidden="true">
          <Chispa size={12} color="#fff" />
        </span>
        <div className="respuesta-cuerpo">
          <Firma nombre="Copiloto" at={m.createdAt} />
          <Markdown source={m.content} onCite={onCite} className="markdown-chat" />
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
    );

  // Orden cronológico alrededor del trabajo del agente.
  const corte = workSince === null ? null : Date.parse(workSince);
  const antes = corte === null ? delaEtapa : delaEtapa.filter((m) => Date.parse(m.createdAt) <= corte);
  const despues = corte === null ? [] : delaEtapa.filter((m) => Date.parse(m.createdAt) > corte);

  return (
    <section className="chat" aria-label={`Conversación sobre ${nombreEtapa}`}>
      <div ref={hiloRef} className="chat-hilo" aria-live="polite">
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

        {mensajes === null && <p className="cargando">Cargando la conversación…</p>}
        {antes.map(renderMensaje)}
        {work && (
          <div ref={trabajoRef} className="chat-trabajo">
            {work}
          </div>
        )}
        {despues.map(renderMensaje)}
        {status}

        {pendiente !== null && (
          <>
            <div className="mensaje-usuario mensaje-enviado" data-pregunta-pendiente>
              <Firma nombre={userName} />
              <div className="burbuja burbuja-usuario">{pendiente}</div>
            </div>
            <div className="respuesta chat-pensando" role="status">
              <span className="espera-chispa chat-pensando-chispa" aria-hidden="true">
                <Chispa size={18} color="var(--accent)" />
              </span>
              <div className="respuesta-cuerpo">
                <Firma nombre="Copiloto" />
                <span className="texto-brillo">Pensando la respuesta…</span>
              </div>
            </div>
          </>
        )}
        <div ref={finRef} />
        {relleno > 0 && <div className="chat-relleno" style={{ height: relleno }} aria-hidden="true" />}
      </div>

      <footer className="chat-pie">
        <div ref={decisionRef} className="chat-decision" />
        {sugeridas.length > 0 && !composer && pendiente === null && (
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
            ref={cajaRef}
            aria-label={composer ? 'Respuesta para el facilitador' : 'Mensaje para el Copiloto'}
            placeholder={composer?.placeholder ?? `Pregunta sobre ${nombreEtapa} o pide un cambio…`}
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

/** Quién escribió un mensaje y a qué hora, como en un chat de equipo. */
export function Firma({ nombre, at }: { nombre: string; at?: string | null }) {
  return (
    <p className="firma-mensaje">
      <strong>{nombre}</strong>
      {at && <time dateTime={at}>{new Date(at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</time>}
    </p>
  );
}
