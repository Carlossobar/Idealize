import { useEffect, useState, type ReactNode } from 'react';
import type { OpenQuestion } from '@idealize/schemas';
import { ArrowRight, CircleHelp, Undo2 } from 'lucide-react';
import { ApiError, api, type PendingGate } from '../api/client';
import { STAGE_LABEL } from '../stages';
import { Markdown } from './Markdown';
import { Chispa } from './Logo';
import { Firma } from './StageChat';
import { BarraDecision, SOLO_LECTURA } from './StageGate';

type GateBloqueantes = Extract<PendingGate, { type: 'answer-blockers' }>;

/** Lo que reemplaza al compositor del Copiloto mientras se responden bloqueantes. */
export interface ComposerOverride {
  placeholder: string;
  onSubmit(text: string): void;
}

interface Ayuda {
  pendiente: boolean;
  respuesta: string | null;
  error: string | null;
}

/**
 * Preguntas bloqueantes de V2 como una conversación con un facilitador: una
 * pregunta a la vez, con por qué importa y respuestas sugeridas. Se responde
 * con un clic o escribiendo en el compositor del chat, y se puede pedir ayuda
 * para decidir, que contesta el Copiloto con el contexto del proyecto.
 *
 * Las respuestas se acumulan acá y se mandan juntas con la barra de decisión,
 * igual que antes: la API sigue recibiendo un mapa id → respuesta.
 */
export function useBlockerFacilitator({
  projectId,
  gate,
  canEdit,
  onAnswer,
  onCite,
  userName = 'Tú',
}: {
  projectId: string;
  gate: GateBloqueantes | null;
  canEdit: boolean;
  onAnswer(answers: Record<string, string>): Promise<void>;
  onCite(n: number): void;
  userName?: string;
}): { hilo: ReactNode; compositor: ComposerOverride | null; barra: ReactNode } {
  const [respuestas, setRespuestas] = useState<Record<string, string>>({});
  const [ayudas, setAyudas] = useState<Record<string, Ayuda>>({});
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Un gate nuevo (otra etapa, otras preguntas) parte la conversación de cero.
  const clave = gate ? `${gate.stage}:${gate.questions.map((q) => q.id).join(',')}` : '';
  useEffect(() => {
    setRespuestas({});
    setAyudas({});
    setEnviando(false);
    setError(null);
  }, [clave]);

  if (gate === null) return { hilo: null, compositor: null, barra: null };

  const preguntas = gate.questions;
  const total = preguntas.length;
  const respondida = (q: OpenQuestion) => (respuestas[q.id] ?? '').trim() !== '';
  const indiceActual = preguntas.findIndex((q) => !respondida(q));
  const actual = indiceActual === -1 ? null : preguntas[indiceActual]!;
  const nRespondidas = preguntas.filter(respondida).length;
  // Se muestran las respondidas y la que toca; las siguientes, todavía no. Un
  // lector no responde, así que las ve todas de una vez.
  const visibles =
    actual === null || !canEdit
      ? preguntas
      : preguntas.filter((q, i) => respondida(q) || i === indiceActual);

  const responder = (id: string, texto: string) => {
    const limpio = texto.trim();
    if (limpio === '') return;
    setRespuestas((r) => ({ ...r, [id]: limpio }));
  };

  const cambiar = (id: string) =>
    setRespuestas((r) => Object.fromEntries(Object.entries(r).filter(([clave]) => clave !== id)));

  const pedirAyuda = async (q: OpenQuestion) => {
    setAyudas((a) => ({ ...a, [q.id]: { pendiente: true, respuesta: null, error: null } }));
    const opciones =
      q.suggestedAnswers.length > 0 ? ` Las opciones son: ${q.suggestedAnswers.join('; ')}.` : '';
    try {
      const { reply } = await api.askCopilot(projectId, {
        stage: gate.stage,
        message: `Ayúdame a decidir esta pregunta bloqueante de ${STAGE_LABEL[gate.stage]}: "${q.question}".${opciones} ¿Qué implica cada opción para mi proyecto y cuál me recomiendas?`,
      });
      setAyudas((a) => ({
        ...a,
        [q.id]: { pendiente: false, respuesta: reply.content, error: null },
      }));
    } catch (cause) {
      const mensaje = cause instanceof ApiError ? cause.message : 'El Copiloto no respondió.';
      setAyudas((a) => ({ ...a, [q.id]: { pendiente: false, respuesta: null, error: mensaje } }));
    }
  };

  const enviar = async () => {
    setEnviando(true);
    setError(null);
    try {
      await onAnswer(respuestas);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'No se pudo enviar.');
      setEnviando(false);
    }
  };

  const hilo = (
    <div className="facilitador" aria-label="Preguntas bloqueantes">
      <Mensaje>
        <p>
          Antes de seguir necesito que tomes {total === 1 ? 'una decisión' : `${total} decisiones`}{' '}
          que solo tú puedes tomar. Si no las tomas, el agente tendría que inventarlas, y eso es
          justo lo que queremos evitar. {total > 1 && 'Vamos una por una.'}
        </p>
      </Mensaje>

      {visibles.map((q) => {
        const i = preguntas.indexOf(q);
        const esActual = q === actual;
        const ayuda = ayudas[q.id];
        return (
          <div key={q.id} className="facilitador-paso">
            <Mensaje>
              <p className="facilitador-numero">
                {i > 0 && 'Anotado. '}Pregunta {i + 1} de {total}
              </p>
              <p className="facilitador-pregunta">{q.question}</p>
              <p className="ayuda">
                <strong>Por qué importa:</strong> {q.rationale}
              </p>
              {esActual && canEdit && (
                <div className="sugerencias">
                  {q.suggestedAnswers.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="chip"
                      onClick={() => responder(q.id, s)}
                    >
                      {s}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="chip chip-ayuda"
                    disabled={ayuda?.pendiente}
                    onClick={() => void pedirAyuda(q)}
                  >
                    <CircleHelp size={13} aria-hidden="true" /> Ayúdame a decidir
                  </button>
                </div>
              )}
              {esActual && canEdit && (
                <p className="ayuda facilitador-pista">
                  Elige una opción o escribe tu respuesta abajo, con tus palabras.
                </p>
              )}
            </Mensaje>

            {ayuda && (
              <Mensaje>
                {ayuda.pendiente ? (
                  <span className="pensando" role="status">
                    pensando
                    <span className="puntos" aria-hidden="true" />
                  </span>
                ) : ayuda.error ? (
                  <p role="alert" className="aviso aviso-error">
                    {ayuda.error}
                  </p>
                ) : (
                  <Markdown source={ayuda.respuesta ?? ''} onCite={onCite} className="markdown-chat" />
                )}
              </Mensaje>
            )}

            {respondida(q) && (
              <div className="mensaje-usuario">
                <Firma nombre={userName} />
                <div className="burbuja burbuja-usuario facilitador-respuesta">
                  {respuestas[q.id]}
                  {canEdit && !enviando && (
                    <button
                      type="button"
                      className="facilitador-cambiar"
                      onClick={() => cambiar(q.id)}
                    >
                      <Undo2 size={12} aria-hidden="true" /> Cambiar
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {!canEdit && (
        <Mensaje>
          <p>Tu rol es de lectura: estas decisiones las toma alguien con permiso de edición.</p>
        </Mensaje>
      )}

      {actual === null && canEdit && (
        <Mensaje>
          <p>Listo, con esto el agente puede seguir. Esto es lo que le voy a pasar:</p>
          <ul className="facilitador-resumen">
            {preguntas.map((q) => (
              <li key={q.id}>
                <span>{q.question}</span>
                <strong>{respuestas[q.id]}</strong>
              </li>
            ))}
          </ul>
          <p className="ayuda">
            Si algo no te convence, pulsa «Cambiar» en esa respuesta. Si está bien, responde y
            continúa.
          </p>
        </Mensaje>
      )}
    </div>
  );

  const barra = (
    <BarraDecision
      etiqueta={`${nRespondidas} de ${total} respondida${total === 1 ? '' : 's'}`}
      enChat
      error={
        error && (
          <p role="alert" className="aviso aviso-error">
            {error}
          </p>
        )
      }
    >
      {canEdit ? (
        <button
          type="button"
          className="boton boton-blanco"
          disabled={enviando || nRespondidas < total}
          onClick={() => void enviar()}
        >
          Responder y continuar <ArrowRight size={16} aria-hidden="true" />
        </button>
      ) : (
        SOLO_LECTURA
      )}
    </BarraDecision>
  );

  const compositor: ComposerOverride | null =
    canEdit && actual !== null
      ? {
          placeholder: `Responde la pregunta ${indiceActual + 1} de ${total}…`,
          onSubmit: (texto) => responder(actual.id, texto),
        }
      : null;

  return { hilo, compositor, barra };
}

function Mensaje({ children }: { children: ReactNode }) {
  return (
    <div className="respuesta">
      <span className="respuesta-avatar" aria-hidden="true">
        <Chispa size={12} color="#fff" />
      </span>
      <div className="respuesta-cuerpo">
        <Firma nombre="Facilitador IA" />
        {children}
      </div>
    </div>
  );
}
