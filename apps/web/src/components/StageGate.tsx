import { useState, type FormEvent } from 'react';
import { DataModel, DiscoveryOutput, type OpenQuestion, type StageId } from '@idealize/schemas';
import type { z } from 'zod';
import { ApiError, type ApprovalDecision, type PendingGate } from '../api/client';
import { STAGE_LABEL } from '../stages';
import { CandidateView } from './CandidateView';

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
      <button type="submit" className="boton" disabled={disabled || !completas}>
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
    <div className="gate gate-bloqueado">
      <h3>
        {STAGE_LABEL[gate.stage]}: {gate.questions.length} pregunta{gate.questions.length === 1 ? '' : 's'} bloqueante
        {gate.questions.length === 1 ? '' : 's'}
      </h3>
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
function schemaFor(stage: StageId): z.ZodType | null {
  if (stage === 'problem-definition' || stage === 'target-users' || stage === 'mvp-scope') return DiscoveryOutput;
  if (stage === 'data-model') return DataModel;
  return null;
}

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
}: {
  gate: Extract<PendingGate, { type: 'approve-stage' }>;
  canEdit: boolean;
  onDecide(decision: ApprovalDecision): Promise<void>;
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

  const aprobarEdicion = async () => {
    let valor: unknown;
    try {
      valor = JSON.parse(editado);
    } catch {
      setError('El contenido editado no es JSON válido.');
      return;
    }
    const schema = schemaFor(gate.stage);
    const resultado = schema?.safeParse(valor);
    if (resultado && !resultado.success) {
      setError(
        resultado.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`)
          .join(' · '),
      );
      return;
    }
    await decidir({ decision: 'approve', edited: resultado?.success ? resultado.data : valor });
  };

  return (
    <div className="gate">
      <h3>Revisa la etapa: {STAGE_LABEL[gate.stage]}</h3>

      {gate.warnings.length > 0 && (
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
      )}

      {modo === 'editar' ? (
        <textarea className="editor-json" aria-label="Contenido de la etapa" rows={24} value={editado} onChange={(e) => setEditado(e.target.value)} spellCheck={false} />
      ) : (
        <CandidateView stage={gate.stage} candidate={gate.candidate} />
      )}

      {!canEdit && <p className="bajada">Tu rol en este proyecto es de lectura: no puedes aprobar etapas.</p>}

      {canEdit && modo === 'revisar' && (
        <div className="formulario">
          <label>
            Comentario (opcional)
            <input value={comentario} onChange={(e) => setComentario(e.target.value)} />
          </label>
          <div className="acciones">
            <button type="button" className="boton boton-secundario" onClick={() => setModo('cambios')} disabled={enviando}>
              Pedir cambios
            </button>
            <button type="button" className="boton boton-secundario" onClick={() => setModo('editar')} disabled={enviando}>
              Editar a mano
            </button>
            <button
              type="button"
              className="boton"
              disabled={enviando}
              onClick={() => decidir({ decision: 'approve', ...(comentario.trim() ? { comment: comentario.trim() } : {}) })}
            >
              Aprobar etapa
            </button>
          </div>
        </div>
      )}

      {canEdit && modo === 'cambios' && (
        <div className="formulario">
          <label>
            ¿Qué hay que cambiar? Una indicación por línea.
            <textarea rows={4} value={notas} onChange={(e) => setNotas(e.target.value)} />
          </label>
          <div className="acciones">
            <button type="button" className="boton boton-secundario" onClick={() => setModo('revisar')}>
              Volver
            </button>
            <button
              type="button"
              className="boton"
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
      )}

      {canEdit && modo === 'editar' && (
        <div className="acciones">
          <button type="button" className="boton boton-secundario" onClick={() => setModo('revisar')}>
            Descartar edición
          </button>
          <button type="button" className="boton" disabled={enviando} onClick={() => void aprobarEdicion()}>
            Aprobar con mis cambios
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="aviso aviso-error">
          {error}
        </p>
      )}
    </div>
  );
}
