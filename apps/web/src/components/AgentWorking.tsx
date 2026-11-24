import { useEffect, useState } from 'react';
import type { StageId } from '@idealize/schemas';
import { Check, RotateCw } from 'lucide-react';
import type { RunProgress } from '../api/client';
import { STAGE_LABEL } from '../stages';
import { AGENT_OF_STAGE } from './CandidateView';
import { Chispa } from './Logo';

/** Qué hace el especialista de cada etapa, para contarlo mientras se espera. */
const TAREAS: Record<StageId, string[]> = {
  'problem-definition': [
    'Leyendo tu idea y los documentos',
    'Acotando el problema',
    'Identificando a quién le sirve',
    'Definiendo el alcance del MVP',
    'Anotando supuestos y casos borde',
  ],
  'target-users': ['Retomando el discovery aprobado', 'Ajustando los usuarios objetivo'],
  'mvp-scope': ['Retomando el discovery aprobado', 'Ajustando el alcance del MVP'],
  'data-model': [
    'Leyendo el alcance aprobado',
    'Definiendo entidades y atributos',
    'Relacionando tablas',
    'Eligiendo índices',
  ],
  'api-design': [
    'Leyendo el modelo de datos',
    'Diseñando los endpoints',
    'Definiendo permisos por rol',
    'Declarando respuestas y errores',
  ],
  'frontend-design': [
    'Recorriendo el flujo principal',
    'Armando el inventario de pantallas',
    'Conectando pantallas con la API',
    'Dibujando wireframes',
  ],
  architecture: [
    'Comparando las arquitecturas del catálogo',
    'Puntuando los criterios del proyecto',
    'Descartando alternativas',
    'Definiendo los componentes',
  ],
  'unit-tests': [
    'Leyendo las reglas de negocio',
    'Eligiendo qué se prueba de forma unitaria',
    'Definiendo entradas y resultados esperados',
    'Buscando casos negativos y límite',
  ],
  'final-review': [
    'Redactando el resumen',
    'Ordenando el plan de implementación',
    'Escribiendo la estrategia de testing',
    'Armando el diseño con sus tokens',
    'Armando los tres documentos',
  ],
};

const VALIDANDO = [
  'V1 cruza la propuesta con lo aprobado',
  'V2 busca decisiones que te tocan a ti',
];
const PREPARANDO = ['Preparando la etapa'];

/** Cuánto suele tardar cada etapa, medido en la corrida de punta a punta (ID-203). */
const DURACION: Record<StageId, string> = {
  'problem-definition': 'unos 3 minutos',
  'target-users': 'unos segundos',
  'mvp-scope': 'unos segundos',
  'data-model': '1 a 2 minutos',
  'api-design': '1 a 2 minutos',
  'frontend-design': '1 a 2 minutos',
  architecture: '1 a 2 minutos',
  'unit-tests': '1 a 2 minutos',
  'final-review': 'alrededor de 1 minuto',
};

const CADA_FRASE_MS = 3200;

function useAhora(intervaloMs: number): number {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setAhora(Date.now()), intervaloMs);
    return () => clearInterval(id);
  }, [intervaloMs]);
  return ahora;
}

function cronometro(desde: string, ahora: number): string {
  const segundos = Math.max(0, Math.floor((ahora - new Date(desde).getTime()) / 1000));
  return `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`;
}

type Paso = 'hecho' | 'activo' | 'pendiente';

/**
 * Mientras un agente trabaja: quién, en qué etapa y en qué paso va, con la
 * chispa en movimiento. El paso sale del checkpointer, no de un temporizador;
 * las frases solo cuentan qué hace el especialista de esa etapa.
 */
export function AgentWorking({
  stage,
  progress,
  queued,
  since,
  stalled = false,
  onRestart,
}: {
  /** Etapa en la que se trabaja; `null` si todavía no se sabe. */
  stage: StageId | null;
  progress: RunProgress | null;
  queued: boolean;
  /** Desde cuándo trabaja el worker en este tramo de la corrida. */
  since: string;
  /** No avanza hace rato: la ejecución que la procesaba se cortó. */
  stalled?: boolean;
  /** Reanuda desde el último paso guardado. Sin él, la persona no puede (lector). */
  onRestart?: () => Promise<void>;
}) {
  const ahora = useAhora(1000);
  const [reanudando, setReanudando] = useState(false);
  const [errorReanudar, setErrorReanudar] = useState<string | null>(null);

  const reanudar = async () => {
    if (!onRestart) return;
    setReanudando(true);
    setErrorReanudar(null);
    try {
      await onRestart();
    } catch (cause) {
      setErrorReanudar(cause instanceof Error ? cause.message : 'No se pudo reanudar.');
    } finally {
      setReanudando(false);
    }
  };
  const validando = !queued && progress?.step === 'validating';
  // Listas fijas: el intervalo de las frases se reinicia solo al cambiar de lista.
  const frases = validando ? VALIDANDO : stage ? TAREAS[stage] : PREPARANDO;
  const [indice, setIndice] = useState(0);

  useEffect(() => {
    setIndice(0);
    if (frases.length < 2) return;
    const id = setInterval(() => setIndice((i) => (i + 1) % frases.length), CADA_FRASE_MS);
    return () => clearInterval(id);
  }, [frases]);

  const agente = stage ? AGENT_OF_STAGE[stage] : 'Los agentes';
  const reintento = (progress?.attempt ?? 1) > 1;
  const titulo = queued
    ? 'En cola: el worker la toma en un momento'
    : (frases[indice] ?? frases[0]!);
  const resumen = queued
    ? 'Corrida en cola.'
    : validando
      ? `V1 y V2 revisan la propuesta de ${agente}.`
      : `${agente} está trabajando${stage ? ` en ${STAGE_LABEL[stage]}` : ''}.`;

  const pasos: { texto: string; estado: Paso }[] = [
    {
      texto: reintento
        ? `${agente} corrige lo que encontró V1 (intento ${progress!.attempt})`
        : `${agente} redacta la propuesta`,
      estado: queued ? 'pendiente' : validando ? 'hecho' : 'activo',
    },
    { texto: 'V1 y V2 la revisan', estado: validando ? 'activo' : 'pendiente' },
    { texto: 'Te toca revisarla', estado: 'pendiente' },
  ];

  return (
    <section
      className={`tarjeta tarjeta-principal espera${stalled ? ' detenida' : ''}`}
      aria-busy={!stalled}
    >
      <p className="solo-lector" role="status" aria-live="polite">
        {resumen}
      </p>
      <div className="espera-cabeza">
        <span className={`espera-chispa${queued ? ' en-cola' : ''}`} aria-hidden="true">
          <Chispa size={30} color="var(--accent)" />
        </span>
        <div className="espera-texto">
          <p className="firma">
            {agente}
            {stage && ` · ${STAGE_LABEL[stage]}`}
          </p>
          <h2 key={titulo} className="texto-brillo" aria-hidden="true">
            {titulo}
          </h2>
          <p className="ayuda">
            {stage && !queued && <>Suele tardar {DURACION[stage]} · </>}
            <span className="cronometro" aria-label="Tiempo transcurrido">
              {cronometro(since, ahora)}
            </span>
          </p>
        </div>
      </div>

      <ol className="espera-pasos" aria-label="Pasos de la etapa">
        {pasos.map((paso) => (
          <li key={paso.texto} className={`paso-${paso.estado}`}>
            <span className="espera-paso-marca" aria-hidden="true">
              {paso.estado === 'hecho' ? (
                <Check size={12} strokeWidth={3} />
              ) : paso.estado === 'activo' ? (
                <Chispa size={12} color="currentColor" />
              ) : null}
            </span>
            {paso.texto}
            <span className="solo-lector">
              {paso.estado === 'hecho' ? ' (listo)' : paso.estado === 'activo' ? ' (en curso)' : ''}
            </span>
          </li>
        ))}
      </ol>

      {stalled && (
        <div className="espera-aviso" role="alert">
          <p>
            <strong>La corrida no avanza hace más de 6 minutos.</strong> La ejecución que la
            procesaba se cortó. Al reanudarla sigue desde su último paso guardado, sin repetir lo
            que ya se hizo.
          </p>
          {onRestart ? (
            <button
              type="button"
              className="boton boton-negro"
              onClick={() => void reanudar()}
              disabled={reanudando}
            >
              <RotateCw size={16} aria-hidden="true" />{' '}
              {reanudando ? 'Reanudando…' : 'Reanudar desde el último paso'}
            </button>
          ) : (
            <p className="ayuda">Un editor del proyecto puede reanudarla.</p>
          )}
          {errorReanudar && <p className="aviso aviso-error">{errorReanudar}</p>}
        </div>
      )}

      <div className="espera-esqueleto" aria-hidden="true">
        <div className="esqueleto linea ancha" />
        <div className="esqueleto linea" />
        <div className="esqueleto linea media" />
      </div>
    </section>
  );
}
