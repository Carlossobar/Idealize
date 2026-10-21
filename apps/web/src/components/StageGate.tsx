import { useState, type FormEvent } from 'react';
import {
  ApiSpec,
  ArchitectureDecision,
  DataModel,
  DiscoveryOutput,
  GeneratedDocuments,
  UxSpec,
  type OpenQuestion,
  type StageId,
} from '@idealize/schemas';
import { Check, CircleAlert, Lightbulb, MessageSquareDiff, Pencil, Undo2 } from 'lucide-react';
import type { z } from 'zod';
import { ApiError, type ApprovalDecision, type PendingGate } from '../api/client';
import { STAGE_LABEL } from '../stages';
import { CandidateView, assumptionsOf, type ApprovedContext } from './CandidateView';

/**
 * Preguntas al usuario (ID-69). Cada pregunta trae sus respuestas sugeridas
 * como atajo, pero la respuesta es libre: el agente la recibe tal cual en su
 * reintento.
 */
export function QuestionsForm({
  questions,
  onSubmit,
  disabled,
}: {
  questions: OpenQuestion[];
  onSubmit(answers: Record<string, string>): Promise<void>;
  disabled: boolean;
}) {
  const [respuestas, setRespuestas] = useState<Record<string, string>>({});
  const completas = questions.every((q) => (respuestas[q.id] ?? '').trim() !== '');

  const enviar = async (evento: FormEvent) => {
    evento.preventDefault();
    await onSubmit(Object.fromEntries(Object.entries(respuestas).map(([id, r]) => [id, r.trim()])));
  };

  return (
    <form onSubmit={enviar} className="formulario">
      {questions.map((q) => (
        <fieldset key={q.id} className="pregunta">
          <legend>{q.question}</legend>
          <p className="ayuda">{q.rationale}</p>
          {q.suggestedAnswers.length > 0 && (
            <div className="sugerencias">
              {q.suggestedAnswers.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => setRespuestas((r) => ({ ...r, [q.id]: s }))}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <textarea
            aria-label={`Respuesta a: ${q.question}`}
            rows={2}
            value={respuestas[q.id] ?? ''}
            onChange={(e) => setRespuestas((r) => ({ ...r, [q.id]: e.target.value }))}
          />
          {q.fallbackAssumption && (
            <p className="ayuda">Si no respondes, el agente asumiría: {q.fallbackAssumption}</p>
          )}
        </fieldset>
      ))}
      <button type="submit" className="boton boton-negro" disabled={disabled || !completas}>
        Responder y continuar
      </button>
    </form>
  );
}

/**
 * Bloqueantes de V2 (ID-71). Mientras haya alguno sin responder, la etapa no
 * se puede aprobar: no hay botón de aprobar, solo el de responder. La API lo
 * hace cumplir igual; la interfaz no lo ofrece para no invitar a un 409.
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
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="tarjeta gate-bloqueado">
      <p className="estado-linea texto-error">
        <CircleAlert size={14} aria-hidden="true" /> Preguntas bloqueantes
      </p>
      <h2>
        {STAGE_LABEL[gate.stage]}: {gate.questions.length} pregunta{gate.questions.length === 1 ? '' : 's'} bloqueante
        {gate.questions.length === 1 ? '' : 's'}
      </h2>
      <p className="bajada">
        El validador encontró decisiones que solo tú puedes tomar. Hasta responderlas, la etapa no avanza.
      </p>
      {canEdit ? (
        <QuestionsForm
          questions={gate.questions}
          disabled={enviando}
          onSubmit={async (answers) => {
            setEnviando(true);
            setError(null);
            try {
              await onAnswer(answers);
            } catch (cause) {
              setError(cause instanceof ApiError ? cause.message : 'No se pudo enviar.');
              setEnviando(false);
            }
          }}
        />
      ) : (
        <ul>
          {gate.questions.map((q) => (
            <li key={q.id}>{q.question}</li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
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

/** El Discovery se revisa con un panel al lado; las vistas anchas, con una barra flotante. */
const CON_PANEL = new Set<StageId>(['problem-definition', 'target-users', 'mvp-scope']);

type Modo = 'revisar' | 'cambios' | 'editar';

/**
 * Gate de aprobación (ID-73): aprobar, pedir cambios con comentarios, o
 * corregir a mano y aprobar. La edición se valida contra el mismo esquema que
 * usa el backend antes de salir del navegador.
 */
export function ApprovalGate({
  gate,
  canEdit,
  onDecide,
  context,
}: {
  gate: Extract<PendingGate, { type: 'approve-stage' }>;
  canEdit: boolean;
  onDecide(decision: ApprovalDecision): Promise<void>;
  context?: ApprovedContext;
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

  const conPanel = CON_PANEL.has(gate.stage);
  const supuestos = conPanel ? assumptionsOf(gate.candidate) : [];
  const pregunta = APPROVAL_QUESTION[gate.stage];

  const formulario =
    modo === 'cambios' ? (
      <div className="formulario">
        <label>
          ¿Qué hay que cambiar? Una indicación por línea.
          <textarea rows={4} value={notas} onChange={(e) => setNotas(e.target.value)} autoFocus />
        </label>
        <div className="acciones">
          <button type="button" className="boton boton-secundario" onClick={() => setModo('revisar')}>
            <Undo2 size={16} aria-hidden="true" /> Volver
          </button>
          <button
            type="button"
            className="boton boton-negro"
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
            Devolver al agente
          </button>
        </div>
      </div>
    ) : modo === 'editar' ? (
      <div className="formulario">
        <p className="ayuda">Al aprobar, el contenido se valida contra el esquema de la etapa y queda marcado como editado a mano.</p>
        <div className="acciones">
          <button type="button" className="boton boton-secundario" onClick={() => setModo('revisar')}>
            Descartar edición
          </button>
          <button type="button" className="boton boton-negro" disabled={enviando} onClick={() => void aprobarEdicion()}>
            Aprobar con mis cambios
          </button>
        </div>
      </div>
    ) : null;

  const errorAlerta = error && (
    <p role="alert" className="aviso aviso-error">
      {error}
    </p>
  );

  const observaciones = gate.warnings.length > 0 && (
    <div className="aviso aviso-alerta">
      <strong>El validador dejó {gate.warnings.length} observación(es):</strong>
      <ul>
        {gate.warnings.map((w) => (
          <li key={w.id}>
            {w.message}
            {w.suggestedFix && <em> — {w.suggestedFix}</em>}
          </li>
        ))}
      </ul>
    </div>
  );

  const contenido =
    modo === 'editar' ? (
      <textarea className="editor-json" aria-label="Contenido de la etapa" rows={28} value={editado} onChange={(e) => setEditado(e.target.value)} spellCheck={false} />
    ) : (
      <CandidateView stage={gate.stage} candidate={gate.candidate} {...(context ? { context } : {})} />
    );

  if (conPanel) {
    return (
      <div className="gate gate-panel">
        <article className="tarjeta tarjeta-principal">
          {observaciones}
          {contenido}
        </article>
        <aside className="gate-lateral">
          <section className="tarjeta decision" aria-label="Decisión de la etapa">
            <p className="estado-linea texto-acento">
              <span className="punto" aria-hidden="true" /> Esperando tu revisión
            </p>
            <h2>{pregunta}</h2>
            {canEdit ? (
              modo === 'revisar' ? (
                <>
                  <p className="ayuda">
                    Al aprobar, esta etapa queda vinculante para las siguientes. Puedes editarla o devolverla al agente con comentarios.
                  </p>
                  <details className="comentario">
                    <summary>Agregar un comentario</summary>
                    <label className="solo-lector" htmlFor="comentario-gate">
                      Comentario (opcional)
                    </label>
                    <input id="comentario-gate" value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Comentario (opcional)" />
                  </details>
                  <button type="button" className="boton boton-negro ancho" disabled={enviando} onClick={() => void aprobar()}>
                    Aprobar etapa <Check size={16} aria-hidden="true" />
                  </button>
                  <div className="dos-botones">
                    <button type="button" className="boton boton-secundario" onClick={() => setModo('editar')} disabled={enviando}>
                      <Pencil size={16} aria-hidden="true" /> Editar
                    </button>
                    <button type="button" className="boton boton-secundario" onClick={() => setModo('cambios')} disabled={enviando}>
                      <MessageSquareDiff size={16} aria-hidden="true" /> Pedir cambios
                    </button>
                  </div>
                </>
              ) : (
                formulario
              )
            ) : (
              <p className="ayuda">Tu rol en este proyecto es de lectura: no puedes aprobar etapas.</p>
            )}
            {errorAlerta}
          </section>
          {supuestos.length > 0 && (
            <section className="tarjeta supuestos" aria-label="Supuestos por confirmar">
              <p className="estado-linea">
                <Lightbulb size={14} aria-hidden="true" /> {supuestos.length} supuesto{supuestos.length === 1 ? '' : 's'} por confirmar
              </p>
              <ul>
                {supuestos.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    );
  }

  return (
    <div className="gate gate-barra">
      {observaciones}
      <article className="tarjeta tarjeta-principal tarjeta-ancha">{contenido}</article>
      {canEdit ? (
        <div className="decision-flotante" role="region" aria-label="Decisión de la etapa">
          {modo === 'revisar' ? (
            <div className="barra-decision">
              <span className="punto" aria-hidden="true" />
              <span className="barra-pregunta">{pregunta}</span>
              <button type="button" className="boton boton-fantasma" onClick={() => setModo('cambios')} disabled={enviando}>
                Pedir cambios
              </button>
              <button type="button" className="boton boton-fantasma" onClick={() => setModo('editar')} disabled={enviando}>
                Editar
              </button>
              <button type="button" className="boton boton-blanco" disabled={enviando} onClick={() => void aprobar()}>
                Aprobar etapa <Check size={16} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="tarjeta panel-decision">
              <h2>{modo === 'cambios' ? 'Pedir cambios' : 'Editar a mano'}</h2>
              {formulario}
            </div>
          )}
          {errorAlerta}
        </div>
      ) : (
        <p className="ayuda">Tu rol en este proyecto es de lectura: no puedes aprobar etapas.</p>
      )}
    </div>
  );
}
