import { useMemo, useRef, useState } from 'react';
import type { ArchitectureDecision } from '@idealize/schemas';
import {
  CRITERION_LABEL,
  NODE_H,
  NODE_W,
  catalogEntry,
  fitScore,
  iconColors,
  iconForComponent,
  layoutArchitecture,
  pointsToPath,
  readComponents,
  readConnections,
  toDrawio,
  topoOrder,
  type ArchLayout,
  type PlacedZone,
} from './arch-layout';
import { Icon, iconPaths, type IconName } from './icons';
import { Eyebrow, downloadText } from './shared';
import './views.css';

const FUENTE = "Geist, 'Geist Variable', system-ui, -apple-system, 'Segoe UI', sans-serif";
const FUENTE_MONO = "'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace";

const ZONA: Record<PlacedZone['zone'], { fill: string; stroke: string; text: string; icon: IconName }> = {
  externo: { fill: '#F7F7F5', stroke: '#E0E0DA', text: '#74747F', icon: 'globo' },
  nube: { fill: '#F5F6FF', stroke: '#C7CBF5', text: '#4F46E5', icon: 'nube' },
  computo: { fill: '#FFFFFF', stroke: '#A5B4FC', text: '#4F46E5', icon: 'capas' },
};

const recortar = (texto: string, max: number) => (texto.length > max ? `${texto.slice(0, max - 1)}…` : texto);

/**
 * Arquitectura elegida por A5 como diagrama de despliegue (desktop-07):
 * zonas de red, componentes con su tecnología y el flujo entre ellos, junto
 * al porqué de la elección y las alternativas descartadas.
 */
export function ArchitectureDiagram({ value }: { value: ArchitectureDecision }) {
  const componentes = useMemo(() => readComponents(value), [value]);
  const conexiones = useMemo(() => readConnections(value, componentes), [value, componentes]);
  const layout = useMemo(() => layoutArchitecture(componentes, conexiones), [componentes, conexiones]);
  const svg = useRef<SVGSVGElement>(null);
  const [foco, setFoco] = useState<string | null>(null);

  const elegida = catalogEntry(value.selectedId);
  const ajuste = elegida ? fitScore(value.projectScores, elegida.scores) : null;
  const nombreElegida = elegida?.name ?? value.selectedId;

  const exportarSvg = () => {
    const el = svg.current;
    if (!el) return;
    downloadText('arquitectura.svg', serializar(el), 'image/svg+xml');
  };
  const exportarPng = () => {
    const el = svg.current;
    if (!el) return;
    void svgAPng(serializar(el), layout.width, layout.height).then((blob) => blob && downloadText('arquitectura.png', blob));
  };

  return (
    <section className="v-raiz v-arq" aria-label="Arquitectura">
      <div className="v-arq-principal">
        {componentes.length > 0 ? (
          <div className="v-arq-lienzo">
            <svg
              ref={svg}
              xmlns="http://www.w3.org/2000/svg"
              width={layout.width}
              height={layout.height}
              viewBox={`-1 -1 ${layout.width + 2} ${layout.height + 2}`}
              role="group"
              aria-labelledby="v-arq-titulo"
              aria-describedby="v-arq-desc"
              fontFamily={FUENTE}
              className="v-arq-svg"
            >
              <title id="v-arq-titulo">Diagrama de la arquitectura {nombreElegida}</title>
              <desc id="v-arq-desc">
                {componentes.map((c) => `${c.name} (${c.technology})`).join(', ')}.
                {conexiones.map((k) => ` ${nombre(componentes, k.from)} hacia ${nombre(componentes, k.to)}${k.label ? `: ${k.label}` : ''}.`).join('')}
              </desc>
              <defs>
                <marker id="v-arq-flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0 10 5 0 10z" fill="#3A3A44" />
                </marker>
                <marker id="v-arq-flecha-activa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0 10 5 0 10z" fill="#4F46E5" />
                </marker>
              </defs>
              <Zones layout={layout} />
              {layout.edges.map((e, i) => {
                const activa = foco !== null && (e.connection.from === foco || e.connection.to === foco);
                return (
                  <path
                    key={`arista-${i}`}
                    d={pointsToPath(e.points)}
                    fill="none"
                    stroke={activa ? '#4F46E5' : '#3A3A44'}
                    strokeWidth={activa ? 1.8 : 1.3}
                    opacity={foco !== null && !activa ? 0.35 : 1}
                    markerEnd={`url(#${activa ? 'v-arq-flecha-activa' : 'v-arq-flecha'})`}
                  />
                );
              })}
              {layout.edges.map((e, i) =>
                e.connection.label ? <EdgeLabel key={`etiqueta-${i}`} x={e.label.x} y={e.label.y} text={e.connection.label} /> : null,
              )}
              {layout.nodes.map((n) => {
                const color = iconColors(n.icon);
                return (
                  <g
                    key={n.component.id}
                    transform={`translate(${n.x} ${n.y})`}
                    tabIndex={0}
                    role="img"
                    aria-label={`${n.component.name}, ${n.component.technology}. ${n.component.responsibility}`}
                    onMouseEnter={() => setFoco(n.component.id)}
                    onMouseLeave={() => setFoco(null)}
                    onFocus={() => setFoco(n.component.id)}
                    onBlur={() => setFoco(null)}
                    className="v-arq-nodo"
                  >
                    <title>{n.component.responsibility}</title>
                    <rect
                      width={NODE_W}
                      height={NODE_H}
                      rx="10"
                      fill="#FFFFFF"
                      stroke={foco === n.component.id ? '#4F46E5' : '#D9D9D3'}
                      strokeWidth={foco === n.component.id ? 1.6 : 1}
                    />
                    <rect x="12" y={(NODE_H - 32) / 2} width="32" height="32" rx="8" fill={color.soft} />
                    <g
                      transform={`translate(${12 + 6} ${(NODE_H - 32) / 2 + 6}) scale(0.833)`}
                      fill="none"
                      stroke={color.ink}
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      {iconPaths(n.icon)}
                    </g>
                    <text x="54" y="27" fontSize="13" fontWeight="600" fill="#0E0E12">
                      {recortar(n.component.name, 21)}
                    </text>
                    <text x="54" y="44" fontSize="11" fill="#74747F">
                      {recortar(n.component.technology, 26)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        ) : (
          <p className="v-apagado">A5 no declaró componentes de despliegue.</p>
        )}

        {componentes.length > 0 && conexiones.length === 0 && (
          <p className="v-nota">
            Esta versión de la arquitectura no declara cómo se conectan los componentes, así que el diagrama solo los
            ubica por zona.
          </p>
        )}

        <StackedView componentes={componentes} conexiones={conexiones} />

        <div className="v-arq-elegida">
          <Eyebrow accent>Arquitectura elegida</Eyebrow>
          <h3 className="v-titulo">{nombreElegida}</h3>
          <p>{value.rationale}</p>
        </div>

        <ul className="v-arq-leyenda" aria-label="Leyenda">
          <li>
            <span className="v-leyenda-linea" aria-hidden="true" /> Flujo de la aplicación
          </li>
          <li>
            <span className="v-leyenda-zona" aria-hidden="true" /> Límite de red
          </li>
          <li>
            <span className="v-leyenda-nodo" aria-hidden="true" /> Componente desplegable
          </li>
        </ul>

        <div className="v-arq-exportar">
          <button type="button" className="v-boton-borde" onClick={() => downloadText('arquitectura.drawio', toDrawio(layout, nombreElegida), 'application/xml')} disabled={componentes.length === 0}>
            <Icon name="descargar" size={14} /> Exportar .drawio
          </button>
          <button type="button" className="v-boton-borde" onClick={exportarPng} disabled={componentes.length === 0}>
            <Icon name="imagen" size={14} /> PNG
          </button>
          <button type="button" className="v-boton-borde" onClick={exportarSvg} disabled={componentes.length === 0}>
            <Icon name="codigo" size={14} /> SVG
          </button>
        </div>
      </div>

      <aside className="v-arq-porque" aria-label="Por qué esta arquitectura">
        <Eyebrow>Por qué esta</Eyebrow>
        {ajuste !== null && (
          <p className="v-ajuste">
            <span className="v-ajuste-numero">{ajuste}</span>
            <span className="v-ajuste-texto">% de ajuste con tu proyecto</span>
          </p>
        )}
        <ul className="v-criterios">
          {Object.entries(value.projectScores).map(([criterio, puntaje]) => (
            <li key={criterio}>
              <div className="v-criterio-cabecera">
                <span>{CRITERION_LABEL[criterio] ?? criterio}</span>
                <span className="v-mono v-apagado">{puntaje}/5</span>
              </div>
              <div className="v-segmentos" role="meter" aria-valuemin={1} aria-valuemax={5} aria-valuenow={puntaje} aria-label={CRITERION_LABEL[criterio] ?? criterio}>
                {[1, 2, 3, 4, 5].map((i) => (
                  <span key={i} className={i <= (puntaje ?? 0) ? 'v-lleno' : ''} />
                ))}
              </div>
            </li>
          ))}
        </ul>

        {value.rejected.length > 0 && (
          <>
            <Eyebrow>Descartadas</Eyebrow>
            <ul className="v-descartadas">
              {value.rejected.map((r) => {
                const entrada = catalogEntry(r.id);
                return (
                  <li key={r.id}>
                    <div className="v-descartada-cabecera">
                      <span className="v-fuerte">{entrada?.name ?? r.id}</span>
                      {entrada && <span className="v-mono v-apagado">{fitScore(value.projectScores, entrada.scores)}%</span>}
                    </div>
                    <p className="v-apagado">{r.reason}</p>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </aside>
    </section>
  );
}

const nombre = (componentes: { id: string; name: string }[], id: string) => componentes.find((c) => c.id === id)?.name ?? id;

function Zones({ layout }: { layout: ArchLayout }) {
  return (
    <>
      {layout.zones.map((z) => {
        const estilo = ZONA[z.zone];
        return (
          <g key={z.zone} transform={`translate(${z.x} ${z.y})`}>
            <rect width={z.width} height={z.height} rx="12" fill={estilo.fill} stroke={estilo.stroke} />
            <g transform="translate(12 10) scale(0.5)" fill="none" stroke={estilo.text} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {iconPaths(estilo.icon)}
            </g>
            <text x="32" y="21" fontFamily={FUENTE_MONO} fontSize="10.5" letterSpacing="0.8" fill={estilo.text}>
              {z.label}
            </text>
          </g>
        );
      })}
    </>
  );
}

function EdgeLabel({ x, y, text }: { x: number; y: number; text: string }) {
  const corto = recortar(text, 26);
  const ancho = corto.length * 6.1 + 14;
  return (
    <g transform={`translate(${x - ancho / 2} ${y - 9})`}>
      <title>{text}</title>
      <rect width={ancho} height="18" rx="9" fill="#FFFFFF" stroke="#E2E2DC" />
      <text x={ancho / 2} y="12.5" textAnchor="middle" fontFamily={FUENTE_MONO} fontSize="10" fill="#3A3A44">
        {corto}
      </text>
    </g>
  );
}

/** En móvil los componentes se apilan en orden de flujo (movil-07). */
function StackedView({
  componentes,
  conexiones,
}: {
  componentes: ReturnType<typeof readComponents>;
  conexiones: ReturnType<typeof readConnections>;
}) {
  const orden = topoOrder(componentes, conexiones);
  return (
    <ol className="v-arq-pila" aria-label="Componentes en orden de flujo">
      {orden.map((c) => {
        const icono = iconForComponent(c);
        const color = iconColors(icono);
        const salidas = conexiones.filter((k) => k.from === c.id);
        return (
          <li key={c.id}>
            <div className="v-arq-pila-nodo">
              <span className="v-arq-pila-icono" style={{ background: color.soft, color: color.ink }}>
                <Icon name={icono} size={16} />
              </span>
              <span className="v-fuerte">{c.name}</span>
              <span className="v-apagado">{c.technology}</span>
            </div>
            {salidas.length > 0 && (
              <p className="v-arq-pila-flujo">
                <span aria-hidden="true">↓</span>
                <span className="v-mono">
                  {salidas.map((k) => `${k.label || 'usa'} → ${nombre(componentes, k.to)}`).join(' · ')}
                </span>
              </p>
            )}
          </li>
        );
      })}
    </ol>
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
