import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArchitectureCriterion,
  type ApiSpec,
  type ArchitectureDecision,
  type DataModel,
  type UserPersona,
} from '@idealize/schemas';
import {
  catalogEntry,
  fitScore,
  iconColors,
  iconForComponent,
  layoutArchitecture,
  readComponents,
  readConnections,
  toDrawio,
  type ArchComponent,
} from './arch-layout';
import { CARD_H, CARD_W, COL_W, layoutColumns, tripSteps, wrapName, type TripStep } from './arch-columns';
import { askCopilot, onShowComponent } from './api-events';
import { matchJourney, type JourneyStep } from './api-journey';
import { Icon, iconPaths } from './icons';
import { downloadText } from './shared';
import './views.css';

type Criterio = (typeof ArchitectureCriterion.options)[number];

const FUENTE = "Geist, 'Geist Variable', system-ui, -apple-system, 'Segoe UI', sans-serif";
const FUENTE_MONO = "'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace";

/** Cada criterio dicho como lo diría quien encargó el producto, con su nivel en palabras. */
const NECESIDAD: Record<Criterio, { label: string; niveles: [string, string, string, string, string] }> = {
  'escala-esperada': { label: 'Escala', niveles: ['muy baja', 'baja', 'media', 'alta', 'masiva'] },
  'complejidad-de-dominio': { label: 'Dominio', niveles: ['simple', 'sencillo', 'medio', 'complejo', 'muy complejo'] },
  'cargas-asincronas': {
    label: 'Tareas en segundo plano',
    niveles: ['ninguna', 'pocas', 'algunas', 'muchas', 'intensas'],
  },
  'madurez-operacional': {
    label: 'Equipo que lo opera',
    niveles: ['sin experiencia', 'pequeño', 'con experiencia', 'con DevOps', 'con SRE'],
  },
  'sensibilidad-a-costo': { label: 'Costo', niveles: ['holgado', 'flexible', 'moderado', 'ajustado', 'mínimo'] },
  portabilidad: {
    label: 'Portabilidad',
    niveles: ['no importa', 'poco importante', 'deseable', 'importante', 'indispensable'],
  },
};

/**
 * La arquitectura de A5 como la revisa quien aprueba: un diagrama por
 * columnas en palabras simples, cómo viaja una acción por el sistema, una
 * ficha por componente y por qué esta arquitectura y no otra.
 */
export function ArchitectureDiagram({
  value,
  journey,
  personas,
  apiSpec,
  dataModel,
}: {
  value: ArchitectureDecision;
  /** Recorrido principal aprobado: da la acción que se sigue por el sistema. */
  journey?: readonly JourneyStep[];
  personas?: UserPersona[];
  apiSpec?: ApiSpec;
  dataModel?: DataModel;
}) {
  const componentes = useMemo(() => readComponents(value), [value]);
  const conexiones = useMemo(() => readConnections(value, componentes), [value, componentes]);
  const layout = useMemo(() => layoutColumns(componentes, conexiones), [componentes, conexiones]);
  const svg = useRef<SVGSVGElement>(null);
  const fichaRef = useRef<HTMLDivElement>(null);

  const elegida = catalogEntry(value.selectedId);
  const nombreElegida = elegida?.name ?? value.selectedId;
  const ajuste = elegida ? fitScore(value.projectScores, elegida.scores) : null;

  // Acciones del recorrido que tienen endpoint: se puede seguir cualquiera.
  const estaciones = useMemo(
    () =>
      journey && apiSpec
        ? matchJourney(journey, apiSpec, dataModel).flatMap((s) => (s.endpoint ? [{ step: s.step, endpoint: s.endpoint }] : []))
        : [],
    [journey, apiSpec, dataModel],
  );
  const inicial = Math.max(
    0,
    estaciones.findIndex((s) => s.endpoint.method !== 'GET'),
  );
  const [estacion, setEstacion] = useState(inicial);
  const elegidaEstacion = estaciones[estacion];
  const pasos = useMemo(() => {
    const nombrePersona = new Map((personas ?? []).map((p) => [p.id, p.name]));
    return tripSteps(
        componentes,
        conexiones,
        elegidaEstacion && apiSpec
          ? {
              ...elegidaEstacion,
              basePath: apiSpec.basePath,
              ...(nombrePersona.get(elegidaEstacion.step.actorPersonaId)
                ? { actor: nombrePersona.get(elegidaEstacion.step.actorPersonaId)! }
                : {}),
            }
          : undefined,
    );
  }, [componentes, conexiones, elegidaEstacion, apiSpec, personas]);
  const numero = new Map(pasos.map((p) => [p.connection, p.n]));

  const primeraLogica = layout.cards.find((c) => c.column === 'logica')?.component.id ?? null;
  const [abierto, setAbierto] = useState<string | null>(primeraLogica);
  useEffect(
    () =>
      onShowComponent((id) => {
        setAbierto(id);
        requestAnimationFrame(() => fichaRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }));
      }),
    [],
  );
  const componenteAbierto = componentes.find((c) => c.id === abierto) ?? null;
  const externos = layout.cards.filter((c) => c.external).length;

  const exportarSvg = () => svg.current && downloadText('arquitectura.svg', serializar(svg.current), 'image/svg+xml');
  const exportarPng = () => {
    const el = svg.current;
    if (!el) return;
    void svgAPng(serializar(el), layout.width, layout.height).then((blob) => blob && downloadText('arquitectura.png', blob));
  };
  const exportarDrawio = () =>
    downloadText(
      'arquitectura.drawio',
      toDrawio(layoutArchitecture(componentes, conexiones), nombreElegida),
      'application/xml',
    );

  return (
    <section className="v-raiz v-arq2" aria-label="Arquitectura">
      <div className="v-api2-resumen">
        <Dato valor={componentes.length} texto={componentes.length === 1 ? 'componente' : 'componentes'} />
        <Dato valor={conexiones.length} texto={conexiones.length === 1 ? 'conexión' : 'conexiones'} />
        {externos > 0 && <Dato valor={externos} texto={externos === 1 ? 'servicio externo' : 'servicios externos'} />}
        {ajuste !== null && <Dato valor={`${ajuste}%`} texto="de ajuste con tu proyecto" />}
      </div>

      <div>
        <p className="v-api2-titulo">Cómo se arma el sistema</p>
        <div className="v-arq2-caja">
          <div className="v-arq2-cab">
            <b>{nombreElegida}</b>
            {componentes.length > 0 && <span className="v-apagado">· pulsa un componente para ver su ficha</span>}
            <details className="v-arq2-exportar">
              <summary>
                Exportar <Icon name="descargar" size={13} />
              </summary>
              <div>
                <button type="button" onClick={exportarDrawio} disabled={componentes.length === 0}>
                  Exportar .drawio
                </button>
                <button type="button" onClick={exportarPng} disabled={componentes.length === 0}>
                  PNG
                </button>
                <button type="button" onClick={exportarSvg} disabled={componentes.length === 0}>
                  SVG
                </button>
              </div>
            </details>
          </div>

          {componentes.length > 0 ? (
            <div className="v-arq2-lienzo">
              <svg
                ref={svg}
                xmlns="http://www.w3.org/2000/svg"
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                width={layout.width}
                height={layout.height}
                role="group"
                aria-label={`Diagrama de la arquitectura ${nombreElegida}`}
                fontFamily={FUENTE}
                className="v-arq2-svg"
              >
                <defs>
                  <marker id="v-arq2-flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0 0 10 5 0 10z" fill="#4F46E5" />
                  </marker>
                </defs>
                {layout.columns.map((c, i) => (
                  <g key={c.id} transform={`translate(${c.x} 0)`}>
                    {c.id === 'logica' && <rect width={COL_W} height={layout.height} fill="#F5F6FF" />}
                    {i > 0 && <line x1="0" x2="0" y1="0" y2={layout.height} stroke="#E6E6E1" strokeDasharray="4 4" />}
                    <text x="10" y="22" fontSize="12" fontWeight="600" fill="#0E0E12">
                      {c.title}
                    </text>
                    <text x="10" y="38" fontSize="10" fontFamily={FUENTE_MONO} fill="#74747F">
                      {c.sub}
                    </text>
                  </g>
                ))}
                {layout.arrows.map((a, i) => (
                  <path key={`f-${i}`} d={a.path} fill="none" stroke="#4F46E5" strokeWidth="1.6" markerEnd="url(#v-arq2-flecha)" />
                ))}
                {layout.cards.map((c) => (
                  <Tarjeta
                    key={c.component.id}
                    componente={c.component}
                    x={c.x}
                    y={c.y}
                    externo={c.external}
                    activa={abierto === c.component.id}
                    onAbrir={() => setAbierto(abierto === c.component.id ? null : c.component.id)}
                  />
                ))}
                {layout.arrows.map((a, i) => {
                  const n = numero.get(a.connection);
                  return n === undefined ? null : (
                    <g key={`n-${i}`} transform={`translate(${a.badge.x} ${a.badge.y})`} aria-hidden="true">
                      <circle r="10" fill="#4F46E5" stroke="#FFFFFF" strokeWidth="3" />
                      <text y="3.8" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#FFFFFF">
                        {n}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          ) : (
            <p className="v-apagado v-arq2-vacio">A5 no declaró componentes de despliegue.</p>
          )}

          {componentes.length > 0 && conexiones.length === 0 && (
            <p className="v-nota v-arq2-vacio">
              Esta versión de la arquitectura no declara cómo se conectan los componentes, así que el diagrama solo los
              ubica por columna.
            </p>
          )}

          {pasos.length > 0 && (
            <Viaje
              pasos={pasos}
              nombre={(id) => componentes.find((c) => c.id === id)?.name ?? id}
              estaciones={estaciones.map((s) => s.step.action)}
              estacion={estacion}
              onEstacion={setEstacion}
            />
          )}
        </div>
      </div>

      {componenteAbierto && (
        <div ref={fichaRef}>
          <Ficha
            componente={componenteAbierto}
            conexiones={conexiones}
            nombre={(id) => componentes.find((c) => c.id === id)?.name ?? id}
            columna={layout.cards.find((c) => c.component.id === componenteAbierto.id)?.column}
            esPrimeraBase={
              componentes.find((c) => c.zone === 'datos' && iconForComponent(c) === 'base')?.id === componenteAbierto.id
            }
            endpoints={apiSpec?.endpoints.length}
            tablas={dataModel?.entities.length}
            onCerrar={() => setAbierto(null)}
          />
        </div>
      )}

      <PorQue value={value} nombreElegida={nombreElegida} ajuste={ajuste} />
    </section>
  );
}

function Dato({ valor, texto }: { valor: number | string; texto: string }) {
  return (
    <div className="v-api2-dato">
      <b>{valor}</b>
      <span>{texto}</span>
    </div>
  );
}

function Tarjeta({
  componente: c,
  x,
  y,
  externo,
  activa,
  onAbrir,
}: {
  componente: ArchComponent;
  x: number;
  y: number;
  externo: boolean;
  activa: boolean;
  onAbrir(): void;
}) {
  const icono = iconForComponent(c);
  const color = iconColors(icono);
  const lineas = wrapName(c.name);
  const tecnologia = c.technology.length > 16 ? `${c.technology.slice(0, 15)}…` : c.technology;
  return (
    <g
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={`${c.name}, ${c.technology}. Ver su ficha`}
      aria-pressed={activa}
      className="v-arq2-tarjeta"
      onClick={onAbrir}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onAbrir();
        }
      }}
    >
      <title>{c.responsibility || c.name}</title>
      {activa && <rect x="-3" y="-3" width={CARD_W + 6} height={CARD_H + 6} rx="13" fill="#EEEDFD" />}
      <rect
        width={CARD_W}
        height={CARD_H}
        rx="10"
        fill="#FFFFFF"
        stroke={activa ? '#4F46E5' : '#D2D2CC'}
        strokeWidth={activa ? 1.6 : 1}
        strokeDasharray={externo ? '4 3' : undefined}
      />
      <rect x="10" y="10" width="22" height="22" rx="6" fill={color.soft} />
      <g transform="translate(14 14) scale(0.583)" fill="none" stroke={color.ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {iconPaths(icono)}
      </g>
      <text x="38" y="25" fontSize="10.5" fill="#74747F">
        {tecnologia}
      </text>
      {lineas.map((l, i) => (
        <text key={i} x="10" y={lineas.length === 1 ? 54 : 48 + i * 15} fontSize="12.5" fontWeight="600" fill="#0E0E12">
          {l}
        </text>
      ))}
    </g>
  );
}

function Viaje({
  pasos,
  nombre,
  estaciones,
  estacion,
  onEstacion,
}: {
  pasos: TripStep[];
  nombre(id: string): string;
  estaciones: string[];
  estacion: number;
  onEstacion(i: number): void;
}) {
  return (
    <div className="v-arq2-viaje" role="region" aria-label="Cómo viaja una acción">
      <div className="v-arq2-viaje-cab">
        <b>{estaciones.length > 0 ? 'Cómo viaja una acción' : 'Cómo viajan los datos'}</b>
        {estaciones.length > 1 && (
          <select
            aria-label="Acción del recorrido"
            value={estacion}
            onChange={(e) => onEstacion(Number(e.target.value))}
          >
            {estaciones.map((a, i) => (
              <option key={i} value={i}>
                {a}
              </option>
            ))}
          </select>
        )}
      </div>
      <ol>
        {pasos.map((p) => (
          <li key={p.n}>
            <i aria-hidden="true">{p.n}</i>
            <span>
              <em>{p.what}</em> · {nombre(p.connection.from)} → {nombre(p.connection.to)}
            </span>
            {p.via && <code>{p.via}</code>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Ficha({
  componente: c,
  conexiones,
  nombre,
  columna,
  esPrimeraBase,
  endpoints,
  tablas,
  onCerrar,
}: {
  componente: ArchComponent;
  conexiones: ReturnType<typeof readConnections>;
  nombre(id: string): string;
  columna: string | undefined;
  esPrimeraBase: boolean;
  endpoints: number | undefined;
  tablas: number | undefined;
  onCerrar(): void;
}) {
  const icono = iconForComponent(c);
  const color = iconColors(icono);
  const entrantes = conexiones.filter((k) => k.to === c.id);
  const salientes = conexiones.filter((k) => k.from === c.id);
  const sirve: string[] = [
    ...(columna === 'logica' && endpoints ? [`${endpoints} ${endpoints === 1 ? 'endpoint' : 'endpoints'}`] : []),
    ...(esPrimeraBase && tablas ? [`${tablas} ${tablas === 1 ? 'tabla' : 'tablas'}`] : []),
  ];
  const lista = (ks: typeof conexiones, extremo: 'from' | 'to') =>
    ks.map((k, i) => (
      <span key={i}>
        {i > 0 && ' · '}
        {nombre(k[extremo])}
        {k.label && (
          <>
            {' '}
            <code>{k.label}</code>
          </>
        )}
      </span>
    ));
  return (
    <div className="v-arq2-ficha" role="region" aria-label={`Ficha de ${c.name}`}>
      <div className="v-arq2-ficha-cab">
        <span className="v-arq2-icono" style={{ background: color.soft, color: color.ink }}>
          <Icon name={icono} size={15} />
        </span>
        <b>{c.name}</b>
        {c.technology && <span className="v-chip v-chip--suave">{c.technology}</span>}
        <button type="button" className="v-arq2-cerrar" onClick={onCerrar}>
          Cerrar <Icon name="cerrar" size={12} />
        </button>
      </div>
      {c.responsibility && <Fila titulo="Qué hace"><p>{c.responsibility}</p></Fila>}
      {c.why && <Fila titulo="Por qué esta tecnología"><p>{c.why}</p></Fila>}
      {entrantes.length > 0 && <Fila titulo="Recibe de"><p>{lista(entrantes, 'from')}</p></Fila>}
      {salientes.length > 0 && <Fila titulo="Habla con"><p>{lista(salientes, 'to')}</p></Fila>}
      {sirve.length > 0 && (
        <Fila titulo="Sirve">
          <p className="v-chips">
            {sirve.map((s) => (
              <span key={s} className="v-chip v-mono">
                {s}
              </span>
            ))}
          </p>
        </Fila>
      )}
      {c.runsOn && <Fila titulo="Dónde corre"><p>{c.runsOn}</p></Fila>}
      <div className="v-api2-acciones">
        <button
          type="button"
          className="v-api2-boton"
          onClick={() => askCopilot(`Sobre el componente ${c.name}${c.technology ? ` (${c.technology})` : ''}: `)}
        >
          <Icon name="chispa" size={12} />
          Preguntar al Copiloto sobre este componente
        </button>
      </div>
    </div>
  );
}

function Fila({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="v-api2-fila">
      <span className="v-api2-rotulo">{titulo}</span>
      <div>{children}</div>
    </div>
  );
}

function PorQue({
  value,
  nombreElegida,
  ajuste,
}: {
  value: ArchitectureDecision;
  nombreElegida: string;
  ajuste: number | null;
}) {
  const notas = new Map((value.needs ?? []).map((n) => [n.criterion, n.note]));
  const alternativas = [
    ...(ajuste !== null ? [{ id: value.selectedId, nombre: nombreElegida, ajuste, razon: value.summary || null, elegida: true }] : []),
    ...value.rejected.map((r) => {
      const entrada = catalogEntry(r.id);
      return {
        id: r.id,
        nombre: entrada?.name ?? r.id,
        ajuste: entrada ? fitScore(value.projectScores, entrada.scores) : null,
        razon: r.reason,
        elegida: false,
      };
    }),
  ].sort((a, b) => Number(b.elegida) - Number(a.elegida) || (b.ajuste ?? 0) - (a.ajuste ?? 0));

  return (
    <section aria-label="Por qué esta arquitectura">
      <p className="v-api2-titulo">Por qué esta y no otra</p>
      <div className="v-arq2-elegida">
        <div className="v-arq2-elegida-cab">
          <b>{nombreElegida}</b>
          {ajuste !== null && (
            <span className="v-arq2-pct">
              {ajuste}%<small>de ajuste</small>
            </span>
          )}
        </div>
        <p>{value.summary || value.rationale}</p>
        <p className="v-apagado">Lo que pesa en tu proyecto, según lo aprobado en las etapas anteriores:</p>
        <ul className="v-arq2-necesidades">
          {ArchitectureCriterion.options.map((c) => {
            const puntaje = value.projectScores[c];
            return (
              <li key={c}>
                <span>{NECESIDAD[c].label}</span>
                {/* La nota de A5 dice lo concreto; el nivel por puntaje solo si no hay nota. */}
                <b>{notas.get(c) ?? NECESIDAD[c].niveles[Math.min(5, Math.max(1, puntaje)) - 1]}</b>
              </li>
            );
          })}
        </ul>
        {value.summary && (
          <details className="v-arq2-justificacion">
            <summary>Ver la justificación técnica completa</summary>
            <p>{value.rationale}</p>
          </details>
        )}
      </div>
      <ul className="v-arq2-alternativas" aria-label="Alternativas">
        {alternativas.map((a) => (
          <li key={a.id} className={a.elegida ? 'v-activa' : ''}>
            <span className="v-arq2-alt-nombre">
              <b>{a.nombre}</b>
              {a.elegida && <span className="v-arq2-etiqueta">Elegida</span>}
            </span>
            {a.ajuste !== null ? (
              <span className="v-arq2-barra">
                <i role="meter" aria-label={`Ajuste de ${a.nombre}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={a.ajuste}>
                  <i style={{ width: `${a.ajuste}%` }} />
                </i>
                {a.ajuste}%
              </span>
            ) : (
              <span />
            )}
            <p>
              {!a.elegida && 'Descartada: '}
              {a.razon}
              {!a.elegida && ajuste !== null && a.ajuste !== null && a.ajuste >= ajuste && (
                <span className="v-arq2-empate">
                  {' '}
                  Encaja igual o mejor en puntaje: se descarta por la razón indicada.
                </span>
              )}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function serializar(el: SVGSVGElement): string {
  const copia = el.cloneNode(true) as SVGSVGElement;
  copia.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copia.removeAttribute('class');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(copia)}`;
}

/** Rasteriza el SVG al doble de resolución. Devuelve null si el navegador no puede. */
async function svgAPng(svg: string, width: number, height: number): Promise<Blob | null> {
  try {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const imagen = new Image();
    await new Promise<void>((resolve, reject) => {
      imagen.onload = () => resolve();
      imagen.onerror = () => reject(new Error('svg'));
      imagen.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(2, 2);
    ctx.drawImage(imagen, 0, 0, width, height);
    URL.revokeObjectURL(url);
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  } catch {
    return null;
  }
}
