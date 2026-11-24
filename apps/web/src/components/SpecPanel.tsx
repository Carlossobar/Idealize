import type { ReactNode } from 'react';
import type { ConsistencyFinding, OpenQuestion, StageId } from '@idealize/schemas';
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  ClipboardCheck,
  ClipboardList,
  MessageCircleQuestion,
} from 'lucide-react';
import { SECTION_OF_STAGE, STAGE_LABEL } from '../stages';
import { specPoints } from './SpecPoints';

export { specPoints, type SpecPoint } from './SpecPoints';

export type SpecStatus =
  | { kind: 'review' }
  | { kind: 'blocked' }
  | { kind: 'working' }
  | { kind: 'approved'; version: number }
  | { kind: 'empty' };

const ESTADO: Record<SpecStatus['kind'], string> = {
  review: 'En revisión',
  blocked: 'Esperando tus respuestas',
  working: 'En construcción',
  approved: 'Aprobada',
  empty: 'Sin propuesta',
};

/**
 * Lo que el agente definió para este proyecto en la etapa que se mira: cuánto
 * de la especificación está completo, qué supuso, qué lo detiene y qué
 * conviene precisar. La decisión de la etapa va al pie de la misma columna.
 */
export function SpecPanel({
  stage,
  candidate,
  questions,
  warnings,
  status,
}: {
  stage: StageId | null;
  candidate: unknown;
  questions: OpenQuestion[];
  warnings: ConsistencyFinding[];
  status: SpecStatus;
}) {
  if (stage === null) {
    return (
      <div className="lienzo-vacio">
        <ClipboardList size={28} aria-hidden="true" />
        <p>
          Cuando el agente proponga la primera etapa, aquí verás qué quedó definido, qué supuso y
          qué falta decidir.
        </p>
      </div>
    );
  }

  const delaSeccion = questions.filter(
    (q) => SECTION_OF_STAGE[q.stage] === SECTION_OF_STAGE[stage],
  );
  const puntos = specPoints(stage, candidate, delaSeccion, warnings);
  const completos = puntos.filter((p) => p.done).length;
  const pendientes = puntos.filter((p) => !p.done);
  const bloqueantes = delaSeccion.filter((q) => q.severity === 'blocking');
  const precision = delaSeccion.filter((q) => q.severity === 'deferrable' && q.answer === null);
  const listo = completos === puntos.length;
  const etiquetaEstado =
    status.kind === 'approved' ? `v${status.version} · ${ESTADO.approved}` : ESTADO[status.kind];

  return (
    <div className="spec">
      <header className="spec-cabecera">
        <div>
          <h2>Especificación del producto</h2>
          <p className="ayuda">
            {STAGE_LABEL[stage]}: revisa lo que el agente definió y decide al pie.
          </p>
        </div>
        <span className={`spec-estado spec-estado-${status.kind}`}>{etiquetaEstado}</span>
      </header>

      <section className="spec-tarjeta" aria-label="Puntos de definición">
        <div className="spec-resumen">
          {listo ? (
            <ClipboardCheck size={22} aria-hidden="true" className="texto-ok" />
          ) : (
            <ClipboardList size={22} aria-hidden="true" />
          )}
          <div>
            <strong>
              {listo ? 'Especificación completa' : 'Especificación todavía en construcción'}
            </strong>
            <p className="ayuda">
              {completos} de {puntos.length} puntos de definición completos.
            </p>
          </div>
        </div>
        {pendientes.length > 0 && (
          <p className="spec-grupo">
            {pendientes.length} punto{pendientes.length === 1 ? '' : 's'} pendiente
            {pendientes.length === 1 ? '' : 's'}
          </p>
        )}
        <ul className="spec-puntos">
          {puntos.map((p) => (
            <li key={p.label} className={p.done ? 'hecho' : ''}>
              <details className="spec-punto">
                <summary>
                  {p.done ? (
                    <CircleCheck size={18} aria-hidden="true" />
                  ) : (
                    <CircleDashed size={18} aria-hidden="true" />
                  )}
                  <span>{p.label}</span>
                  <small>{p.done ? 'Completo' : 'Pendiente'}</small>
                  <ChevronDown size={15} aria-hidden="true" className="spec-chevron" />
                </summary>
                <div className="spec-detalle">
                  {p.detail || <p className="ayuda">Todavía no está definido en la propuesta.</p>}
                </div>
              </details>
            </li>
          ))}
        </ul>
      </section>

      <Grupo
        icono={<CircleAlert size={16} aria-hidden="true" />}
        titulo="Preguntas bloqueantes"
        n={bloqueantes.length}
        vacio="El validador no encontró decisiones que detengan esta etapa."
      >
        {bloqueantes.map((q) => (
          <li
            key={q.id}
            className={`spec-item ${q.answer === null ? 'spec-bloqueante' : 'spec-resuelta'}`}
          >
            <p>{q.question}</p>
            {q.answer === null ? (
              <small className="texto-error">
                Sin responder: la etapa no avanza hasta que decidas, en el chat.
              </small>
            ) : (
              <small>
                <strong>Tu respuesta:</strong> {q.answer}
              </small>
            )}
          </li>
        ))}
      </Grupo>

      <Grupo
        icono={<MessageCircleQuestion size={16} aria-hidden="true" />}
        titulo="Requieren precisión"
        n={precision.length}
        vacio="No hay detalles abiertos: lo que falta, el agente ya lo declaró como supuesto."
      >
        {precision.map((q) => (
          <li key={q.id} className="spec-item spec-precision">
            <p>{q.question}</p>
            {q.fallbackAssumption && (
              <small>
                <strong>Si no lo precisas:</strong> {q.fallbackAssumption}
              </small>
            )}
          </li>
        ))}
      </Grupo>
    </div>
  );
}

function Grupo({
  icono,
  titulo,
  n,
  vacio,
  children,
}: {
  icono: ReactNode;
  titulo: string;
  n: number;
  vacio: string;
  children: ReactNode;
}) {
  return (
    <section className="spec-seccion">
      <h3>
        {icono} {titulo} <span className="etiqueta">{n}</span>
      </h3>
      {n === 0 ? <p className="ayuda">{vacio}</p> : <ul className="spec-lista">{children}</ul>}
    </section>
  );
}
