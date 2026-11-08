import { createPortal } from 'react-dom';
import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  ApiSpec,
  ArchitectureDecision,
  DataModel,
  DiscoveryOutput,
  GeneratedDocuments,
  UxSpec,
  type ConsistencyFinding,
  type OpenQuestion,
  type StageId,
} from '@idealize/schemas';
import {
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  Lightbulb,
  MessageSquare,
  MessageSquareDiff,
  Pencil,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import type { z } from 'zod';
import { ApiError, type ApprovalDecision, type PendingGate } from '../api/client';
import { STAGE_LABEL } from '../stages';
import { CandidateView, assumptionsOf, type ApprovedContext } from './CandidateView';

/**
 * Preguntas al usuario (ID-69), una card por pregunta. Cada pregunta trae sus
 * respuestas sugeridas como atajo, pero la respuesta es libre: el agente la
 * recibe tal cual en su reintento.
 */
export function QuestionsForm({
  questions,
  answers,
  onChange,
  disabled,
}: {
  questions: OpenQuestion[];
  answers: Record<string, string>;
  onChange(id: string, answer: string): void;
  disabled: boolean;
}) {
  return (
    <ol className="grilla-pendientes una-columna">
      {questions.map((q, i) => {
        const respondida = (answers[q.id] ?? '').trim() !== '';
        return (
          <li key={q.id} className={`tarjeta-pendiente tarjeta-pregunta${respondida ? ' respondida' : ''}`} style={{ '--i': i } as CSSProperties}>
            <fieldset className="pregunta" disabled={disabled}>
              <p className="pendiente-cabeza">
                {respondida ? <CircleCheck size={14} aria-hidden="true" className="texto-ok" /> : <CircleAlert size={14} aria-hidden="true" className="texto-error" />}
                Pregunta {i + 1} de {questions.length}
              </p>
              <legend>{q.question}</legend>
              <p className="ayuda">{q.rationale}</p>
              {q.suggestedAnswers.length > 0 && (
                <div className="sugerencias">
                  {q.suggestedAnswers.map((s) => (
                    <button key={s} type="button" className={`chip${answers[q.id] === s ? ' chip-activo' : ''}`} onClick={() => onChange(q.id, s)}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
              <textarea aria-label={`Respuesta a: ${q.question}`} rows={2} value={answers[q.id] ?? ''} onChange={(e) => onChange(q.id, e.target.value)} />
              {q.fallbackAssumption && <p className="ayuda">Si no respondes, el agente asumiría: {q.fallbackAssumption}</p>}
            </fieldset>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Barra de decisión. Es la misma en todas las etapas y en los bloqueantes: fija
 * abajo, con la acción principal siempre en el extremo derecho. Lo que haga
 * falta escribir (un comentario, los cambios) se abre encima, sin moverla.
 */
function BarraDecision({
  etiqueta,
  pendientes = 0,
  panel,
  error,
  enChat = false,
  children,
}: {
  etiqueta: string;
  pendientes?: number;
  panel?: ReactNode;
  error?: ReactNode;
  /** Dentro del chat, arriba del compositor, en vez de flotar sobre la página. */
  enChat?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={enChat ? 'decision-en-chat aparecer' : 'decision-flotante'} role="region" aria-label="Decisión de la etapa">
      {panel && <div className="tarjeta panel-decision">{panel}</div>}
      {error}
      <div className="barra-decision">
        <span className="punto" aria-hidden="true" />
        <span className="barra-pregunta">{etiqueta}</span>
        {pendientes > 0 && (
          <a href="#pendientes" className="barra-pendientes">
            {pendientes} pendiente{pendientes === 1 ? '' : 's'}
          </a>
        )}
        <span className="barra-acciones">{children}</span>
      </div>
    </div>
  );
}

const SOLO_LECTURA = <span className="barra-solo-lectura">Tu rol es de lectura: no puedes decidir en esta etapa.</span>;

/**
 * Observaciones del validador y supuestos por confirmar, como lista y al final
 * de la etapa: primero se lee la propuesta, después lo que conviene mirar
 * antes de decidir.
 */
export function Pendientes({ warnings, assumptions }: { warnings: ConsistencyFinding[]; assumptions: string[] }) {
  if (warnings.length === 0 && assumptions.length === 0) return null;
  return (
    <section id="pendientes" className="pendientes" aria-labelledby="pendientes-titulo">
      <h2 id="pendientes-titulo">Observaciones y pendientes</h2>
      <p className="ayuda">No impiden aprobar, pero conviene revisarlos antes de decidir.</p>

      {warnings.length > 0 && (
        <>
          <h3 className="pendientes-grupo">
            Observaciones del validador <span className="etiqueta">{warnings.length}</span>
          </h3>
          <ul className="lista-pendientes">
            {warnings.map((w) => {
              const refs = w.refs.filter((r) => r.id !== 'postcheck');
              return (
                <li key={w.id} className={`pendiente-fila pendiente-${w.severity}`}>
                  <span className="pendiente-icono" aria-hidden="true">
                    {w.severity === 'error' ? <CircleAlert size={16} /> : <TriangleAlert size={16} />}
                  </span>
                  <div className="pendiente-cuerpo">
                    <p className="pendiente-texto">{w.message}</p>
                    {w.suggestedFix && <p className="pendiente-sugerencia">{w.suggestedFix}</p>}
                    <p className="pendiente-meta">
                      <span className="pendiente-nivel">{w.severity === 'error' ? 'Sin resolver' : 'Aviso'}</span>
                      <span>{w.detectedBy === 'deterministic' ? 'Regla' : 'V1'}</span>
                      <code>{w.code}</code>
                      {refs.length > 0 && <span>{refs.map((r) => r.id).join(', ')}</span>}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {assumptions.length > 0 && (
        <>
          <h3 className="pendientes-grupo">
            Supuestos por confirmar <span className="etiqueta">{assumptions.length}</span>
          </h3>
          <ul className="lista-pendientes">
            {assumptions.map((a) => (
              <li key={a} className="pendiente-fila pendiente-supuesto">
                <span className="pendiente-icono" aria-hidden="true">
                  <Lightbulb size={16} />
                </span>
                <div className="pendiente-cuerpo">
                  <p className="pendiente-texto">{a}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * Bloqueantes de V2 (ID-71). Mientras haya alguno sin responder, la etapa no
 * se puede aprobar: no hay botón de aprobar, solo el de responder, en el mismo
 * lugar de la barra. La API lo hace cumplir igual; la interfaz no lo ofrece
 * para no invitar a un 409.
 */
export function BlockersPanel({
  gate,
  canEdit,
  onAnswer,
}: {
  gate: Extract<PendingGate, { type: 'answer-blockers' }>;
  canEdit: boolean;
  onAnswer(answers: Record<string, string>): Promise<void>;
}) {
  const [respuestas, setRespuestas] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = gate.questions.length;
  const respondidas = gate.questions.filter((q) => (respuestas[q.id] ?? '').trim() !== '').length;

  const enviar = async () => {
    setEnviando(true);
    setError(null);
    try {
      await onAnswer(Object.fromEntries(Object.entries(respuestas).map(([id, r]) => [id, r.trim()])));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo enviar.');
      setEnviando(false);
    }
  };

  return (
    <div className="gate aparecer">
      <div className="tarjeta gate-bloqueado">
        <p className="estado-linea texto-error">
          <CircleAlert size={14} aria-hidden="true" /> Preguntas bloqueantes
        </p>
        <h2>
          {STAGE_LABEL[gate.stage]}: {total} pregunta{total === 1 ? '' : 's'} bloqueante{total === 1 ? '' : 's'}
        </h2>
        <p className="bajada">El validador encontró decisiones que solo tú puedes tomar. Hasta responderlas, la etapa no avanza.</p>
      </div>
      {canEdit ? (
        <QuestionsForm questions={gate.questions} answers={respuestas} onChange={(id, r) => setRespuestas((actual) => ({ ...actual, [id]: r }))} disabled={enviando} />
      ) : (
        <ul className="grilla-pendientes una-columna">
          {gate.questions.map((q, i) => (
            <li key={q.id} className="tarjeta-pendiente tarjeta-pregunta" style={{ '--i': i } as CSSProperties}>
              <p className="pendiente-cabeza">
                <CircleAlert size={14} aria-hidden="true" className="texto-error" /> Pregunta {i + 1} de {total}
              </p>
              <p className="pendiente-texto">{q.question}</p>
            </li>
          ))}
        </ul>
      )}
      <BarraDecision
        etiqueta={`${respondidas} de ${total} respondida${total === 1 ? '' : 's'}`}
        error={
          error && (
            <p role="alert" className="aviso aviso-error">
              {error}
            </p>
          )
        }
      >
        {canEdit ? (
          <button type="button" className="boton boton-blanco" disabled={enviando || respondidas < total} onClick={() => void enviar()}>
            Responder y continuar <ArrowRight size={16} aria-hidden="true" />
          </button>
        ) : (
          SOLO_LECTURA
        )}
      </BarraDecision>
    </div>
  );
}

/** Esquema con el que se valida una edición manual antes de mandarla. */
function schemaFor(stage: StageId): z.ZodType {
  if (stage === 'problem-definition' || stage === 'target-users' || stage === 'mvp-scope') return DiscoveryOutput;
  if (stage === 'data-model') return DataModel;
  if (stage === 'api-design') return ApiSpec;
  if (stage === 'frontend-design') return UxSpec;
  if (stage === 'architecture') return ArchitectureDecision;
  return GeneratedDocuments;
}

/** La pregunta que la persona responde al aprobar cada etapa. */
export const APPROVAL_QUESTION: Record<StageId, string> = {
  'problem-definition': '¿El problema está bien planteado?',
  'target-users': '¿Son estas las personas correctas?',
  'mvp-scope': '¿Es el alcance justo para el MVP?',
  'data-model': '¿Apruebas el modelo?',
  'api-design': '¿Apruebas la API?',
  'frontend-design': '¿Apruebas las pantallas?',
  architecture: '¿Apruebas la arquitectura?',
  'final-review': '¿Entregamos estos documentos?',
};

/** Etapas del discovery: sus supuestos se confirman al aprobarlas. */
const DEL_DISCOVERY = new Set<StageId>(['problem-definition', 'target-users', 'mvp-scope']);

type Modo = 'revisar' | 'comentar' | 'cambios' | 'editar';

/**
 * Gate de aprobación (ID-73): aprobar, pedir cambios con comentarios, o
 * corregir a mano y aprobar. La edición se valida contra el mismo esquema que
 * usa el backend antes de salir del navegador.
 *
 * Todas las etapas comparten la misma disposición: la propuesta, después las
 * observaciones y pendientes en cards, y la barra de decisión fija abajo.
 */
export function ApprovalGate({
  gate,
  canEdit,
  onDecide,
  context,
  decisionContainer,
}: {
  gate: Extract<PendingGate, { type: 'approve-stage' }>;
  canEdit: boolean;
  onDecide(decision: ApprovalDecision): Promise<void>;
  context?: ApprovedContext;
  /**
   * Dónde va la decisión. Sin la prop, flota al pie de la página; con un
   * elemento, se monta ahí, justo arriba del compositor del chat, y la propuesta queda
   * en el hilo. `null` mientras ese elemento todavía no existe.
   */
  decisionContainer?: HTMLElement | null;
}) {
  const [modo, setModo] = useState<Modo>('revisar');
  const [comentario, setComentario] = useState('');
  const [notas, setNotas] = useState('');
  const [editado, setEditado] = useState(() => JSON.stringify(gate.candidate, null, 2));
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const decidir = async (decision: ApprovalDecision) => {
    setEnviando(true);
    setError(null);
    try {
      await onDecide(decision);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo enviar la decisión.');
      setEnviando(false);
    }
  };

  const aprobar = () => decidir({ decision: 'approve', ...(comentario.trim() ? { comment: comentario.trim() } : {}) });

  const aprobarEdicion = async () => {
    let valor: unknown;
    try {
      valor = JSON.parse(editado);
    } catch {
      setError('El contenido editado no es JSON válido.');
      return;
    }
    const resultado = schemaFor(gate.stage).safeParse(valor);
    if (!resultado.success) {
      setError(
        resultado.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`)
          .join(' · '),
      );
      return;
    }
    await decidir({ decision: 'approve', edited: resultado.data });
  };

  const volver = () => {
    setModo('revisar');
    setError(null);
  };

  const supuestos = DEL_DISCOVERY.has(gate.stage) ? assumptionsOf(gate.candidate) : [];
  const pendientes = gate.warnings.length + supuestos.length;

  const panel =
    modo === 'comentar' ? (
      <label>
        Comentario para la aprobación (opcional)
        <input value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Queda junto a la aprobación en la bitácora" autoFocus />
      </label>
    ) : modo === 'cambios' ? (
      <label>
        ¿Qué hay que cambiar? Una indicación por línea.
        <textarea rows={4} value={notas} onChange={(e) => setNotas(e.target.value)} autoFocus />
      </label>
    ) : modo === 'editar' ? (
      <p className="ayuda">Editas el JSON de la etapa. Al aprobar, se valida contra su esquema y queda marcado como editado a mano.</p>
    ) : null;

  const aprobarEtapa = (
    <button type="button" className="boton boton-blanco" disabled={enviando} onClick={() => void aprobar()}>
      Aprobar etapa <Check size={16} aria-hidden="true" />
    </button>
  );

  const acciones = !canEdit ? (
    SOLO_LECTURA
  ) : modo === 'revisar' ? (
    <>
      <button type="button" className="boton boton-fantasma" onClick={() => setModo('comentar')} disabled={enviando}>
        <MessageSquare size={15} aria-hidden="true" />
        <span className="etiqueta-boton">{comentario.trim() ? 'Comentario ✓' : 'Comentar'}</span>
      </button>
      <button type="button" className="boton boton-fantasma" onClick={() => setModo('cambios')} disabled={enviando}>
        <MessageSquareDiff size={15} aria-hidden="true" />
        <span className="etiqueta-boton">Pedir cambios</span>
      </button>
      <button type="button" className="boton boton-fantasma" onClick={() => setModo('editar')} disabled={enviando}>
        <Pencil size={15} aria-hidden="true" />
        <span className="etiqueta-boton">Editar</span>
      </button>
      {aprobarEtapa}
    </>
  ) : modo === 'comentar' ? (
    <>
      <button type="button" className="boton boton-fantasma" onClick={volver}>
        <Undo2 size={15} aria-hidden="true" />
        <span className="etiqueta-boton">Volver</span>
      </button>
      {aprobarEtapa}
    </>
  ) : modo === 'cambios' ? (
    <>
      <button type="button" className="boton boton-fantasma" onClick={volver}>
        <Undo2 size={15} aria-hidden="true" />
        <span className="etiqueta-boton">Volver</span>
      </button>
      <button
        type="button"
        className="boton boton-blanco"
        disabled={enviando || notas.trim() === ''}
        onClick={() =>
          decidir({
            decision: 'reject',
            notes: notas
              .split('\n')
              .map((n) => n.trim())
              .filter(Boolean),
          })
        }
      >
        Devolver al agente <ArrowRight size={16} aria-hidden="true" />
      </button>
    </>
  ) : (
    <>
      <button type="button" className="boton boton-fantasma" onClick={volver}>
        Descartar edición
      </button>
      <button type="button" className="boton boton-blanco" disabled={enviando} onClick={() => void aprobarEdicion()}>
        Aprobar con mis cambios <Check size={16} aria-hidden="true" />
      </button>
    </>
  );

  return (
    <div className="gate aparecer">
      <article className={`tarjeta tarjeta-principal${DEL_DISCOVERY.has(gate.stage) ? '' : ' tarjeta-ancha'}`}>
        {modo === 'editar' ? (
          <textarea className="editor-json" aria-label="Contenido de la etapa" rows={28} value={editado} onChange={(e) => setEditado(e.target.value)} spellCheck={false} />
        ) : (
          <CandidateView stage={gate.stage} candidate={gate.candidate} {...(context ? { context } : {})} />
        )}
      </article>

      <Pendientes warnings={gate.warnings} assumptions={supuestos} />

      {decisionContainer === undefined
        ? barra(false)
        : decisionContainer !== null && createPortal(barra(true), decisionContainer)}
    </div>
  );

  function barra(enChat: boolean) {
    return (
      <BarraDecision
        etiqueta={APPROVAL_QUESTION[gate.stage]}
        pendientes={pendientes}
        panel={canEdit ? panel : null}
        enChat={enChat}
        error={
          error && (
            <p role="alert" className="aviso aviso-error">
              {error}
            </p>
          )
        }
      >
        {acciones}
      </BarraDecision>
    );
  }
}
