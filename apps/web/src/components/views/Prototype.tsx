import { useEffect, type CSSProperties, type ReactNode } from 'react';
import {
  DENSITY_SPACING,
  SHAPE_RADIUS,
  contrastChecks,
  type Screen,
  type VisualSystem,
} from '@idealize/schemas';
import { CitationChip } from '../Citations';
import type { Device } from './Wireframe';

type Block = Screen['blocks'][number];

const NOMBRE_COLOR: Record<keyof VisualSystem['palette'], string> = {
  primary: 'Primario',
  accent: 'Acento',
  background: 'Fondo',
  surface: 'Superficie',
  text: 'Texto',
  muted: 'Secundario',
  success: 'Éxito',
  error: 'Error',
};

/** Carga las tipografías del sistema desde Google Fonts, una vez por familia. */
export function useGoogleFonts(familias: string[]) {
  const clave = [...new Set(familias)].sort().join('|');
  useEffect(() => {
    if (typeof document === 'undefined' || clave === '') return;
    const id = `idealize-fuentes-${clave.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?${clave
      .split('|')
      .map((f) => `family=${f.replace(/ /g, '+')}:wght@400;600;700`)
      .join('&')}&display=swap`;
    document.head.appendChild(link);
  }, [clave]);
}

/** Variables CSS del producto diseñado: el prototipo se pinta solo con ellas. */
export function systemVars(s: VisualSystem): CSSProperties {
  const p = s.palette;
  return {
    '--p-primario': p.primary.hex,
    '--p-acento': p.accent.hex,
    '--p-fondo': p.background.hex,
    '--p-superficie': p.surface.hex,
    '--p-texto': p.text.hex,
    '--p-apagado': p.muted.hex,
    '--p-exito': p.success.hex,
    '--p-error': p.error.hex,
    '--p-titulos': `'${s.headingFont}', system-ui, sans-serif`,
    '--p-cuerpo': `'${s.bodyFont}', system-ui, sans-serif`,
    '--p-radio': SHAPE_RADIUS[s.shape],
    '--p-gap': DENSITY_SPACING[s.density].gap,
    '--p-pad': DENSITY_SPACING[s.density].padding,
  } as CSSProperties;
}

/**
 * Lo que A4 decidió sobre cómo se ve el producto: qué tomó de cada fuente de
 * inspiración, la paleta (con la fuente de cada color), las tipografías, la
 * forma, la densidad, el tono y por qué.
 */
export function VisualSystemCard({
  system,
  sourceNames = {},
  onCite,
}: {
  system: VisualSystem;
  sourceNames?: Record<number, string>;
  onCite?: (n: number) => void;
}) {
  useGoogleFonts([system.headingFont, system.bodyFont]);
  const cita = (n: number) => (
    <CitationChip
      key={n}
      n={n}
      {...(sourceNames[n] ? { title: sourceNames[n] } : {})}
      {...(onCite ? { onCite } : {})}
    />
  );
  const contraste = contrastChecks(system);
  return (
    <section className="v-sv" aria-label={`Sistema visual de ${system.appName}`}>
      {system.inspiration.length > 0 && (
        <>
          <p className="v-sv-titulo">Tomado de tus fuentes de inspiración</p>
          <div className="v-sv-fuentes">
            {system.inspiration.map((f) => (
              <div key={f.source} className="v-sv-fuente">
                <header>
                  {cita(f.source)}
                  <span>{sourceNames[f.source] ?? `Fuente ${f.source}`}</span>
                </header>
                <ul>
                  {f.taken.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}

      <p className="v-sv-titulo">Sistema visual de {system.appName}</p>
      {system.inspiration.length > 0 && (
        <p className="v-sv-nota">
          Los colores con número vienen de esa fuente; el resto lo propuso el agente para completar
          la paleta y cumplir el contraste.
        </p>
      )}
      <div className="v-sv-grid">
        <div className="v-sv-col">
          <ul className="v-sv-paleta" aria-label="Paleta">
            {(Object.keys(NOMBRE_COLOR) as (keyof VisualSystem['palette'])[]).map((k) => {
              const c = system.palette[k];
              return (
                <li key={k}>
                  <i style={{ background: c.hex }} aria-hidden="true" />
                  {c.fromSource !== null && (
                    <span className="v-sv-origen">{cita(c.fromSource)}</span>
                  )}
                  <span>
                    {NOMBRE_COLOR[k]}
                    <code>{c.hex}</code>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="v-chips">
            <span className="v-chip v-chip--suave">Forma {system.shape}</span>
            <span className="v-chip v-chip--suave">
              Densidad {system.density === 'comoda' ? 'cómoda' : 'compacta'}
            </span>
            <span className="v-chip v-chip--suave">Tono: {system.tone}</span>
          </p>
        </div>
        <div className="v-sv-col">
          <div className="v-sv-tipos">
            <small>Títulos · {system.headingFont}</small>
            <span
              className="v-sv-muestra-titulo"
              style={{ fontFamily: `'${system.headingFont}', system-ui` }}
            >
              {system.appName}
            </span>
            <small>Texto · {system.bodyFont}</small>
            <span style={{ fontFamily: `'${system.bodyFont}', system-ui` }}>
              Así se leen las etiquetas, las tablas y los mensajes de la aplicación.
            </span>
          </div>
          <div>
            <p className="v-sv-titulo">Por qué</p>
            <ul className="v-sv-porque">
              {system.rationale.map((r) => (
                <li key={r.text}>
                  {r.text}
                  {r.sources.map(cita)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      {contraste.some((c) => !c.ok) && (
        <p className="v-sv-aviso">
          Hay pares sin contraste AA:{' '}
          {contraste
            .filter((c) => !c.ok)
            .map((c) => `${c.pair} (${c.ratio.toFixed(1)}:1)`)
            .join(', ')}
          .
        </p>
      )}
    </section>
  );
}

type Tono = 'exito' | 'aviso' | 'error' | 'neutro';

/** Palabras que delatan el estado de una fila, para pintarlo como etiqueta. */
const TONOS: [Tono, RegExp][] = [
  ['error', /atrasad|vencid|rechazad|dañad|perdid|bloquead|cancelad|falla|sin asignar|fuera de servicio|crític/i],
  ['aviso', /pendiente|borrador|por vencer|en revisi|reservad|en espera|prestad|por aprobar|requiere|en curso|mantenci/i],
  ['exito', /disponible|activ[oa]|aprobad|completad|devuelt|al día|publicad|pagad|confirmad|entregad|^ok$|vigente|listo/i],
];

/** El tono de un texto de estado, o `null` si no parece un estado. */
export function toneOf(texto: string): Tono | null {
  if (texto.length > 28) return null;
  for (const [tono, re] of TONOS) if (re.test(texto)) return tono;
  return null;
}

/** Códigos e identificadores: "ACT-GPU-004", "#1042", "SKU 33-A". */
const PARECE_CODIGO = /^(#?\d[\d.,:/-]*|[A-Z]{2,}[-_ ]?[A-Z0-9][A-Z0-9-]*)$/;

const Etiqueta = ({ tono, children }: { tono: Tono; children: ReactNode }) => (
  <span className={`v-hf-estado v-hf-estado--${tono}`}>{children}</span>
);

type Destino = { id: string; name: string };

/** Los botones seguidos van en una fila, como una barra de acciones. */
function agruparBotones(bloques: Block[]): (Block | Block[])[] {
  const salida: (Block | Block[])[] = [];
  for (const b of bloques) {
    const ultimo = salida.at(-1);
    if (b.kind === 'boton' && Array.isArray(ultimo)) ultimo.push(b);
    else if (b.kind === 'boton') salida.push([b]);
    else salida.push(b);
  }
  return salida.map((g) => (Array.isArray(g) && g.length === 1 ? g[0]! : g));
}

/** Pantallas que van en el menú principal: las de destino (formularios, fichas) no. */
function menuDe(screens: Screen[]): Destino[] {
  const principales = screens.filter(
    (s) => s.pattern === null || !['formulario', 'ficha'].includes(s.pattern),
  );
  return (principales.length >= 2 ? principales : screens).slice(0, 5).map((s) => ({ id: s.id, name: s.name }));
}

/**
 * Una pantalla en alta fidelidad, dentro de la estructura de la app que A4
 * eligió (barra lateral, barra superior o pestañas abajo) y con la
 * disposición de su patrón (catálogo, tablero, formulario…). Se pinta solo
 * con el sistema visual del proyecto. Lo que lleva a otra pantalla es un
 * botón de verdad: el prototipo se recorre con clics, también desde el menú.
 */
export function HiFiScreen({
  screen,
  system,
  device,
  screens = [screen],
  screenName,
  onNavigate,
}: {
  screen: Screen;
  system: VisualSystem;
  device: Device;
  /** Todas las pantallas, para armar el menú de la app. */
  screens?: Screen[];
  screenName(id: string): string;
  onNavigate(id: string): void;
}) {
  useGoogleFonts([system.headingFont, system.bodyFont, ...(system.dataFont ? [system.dataFont] : [])]);
  const porId = new Map(screen.blocks.map((b) => [b.id, b]));
  const hijos = new Set(screen.blocks.flatMap((b) => b.children));
  // El menú lo pone la estructura de la app; los bloques de navegación sobran.
  const raiz = screen.blocks.filter((b) => !hijos.has(b.id) && b.kind !== 'navegacion');
  const patron = screen.pattern;
  // En un tablero, los indicadores van arriba, justo bajo el título.
  const ordenados =
    patron === 'tablero'
      ? [
          ...raiz.filter((b) => b.kind === 'encabezado'),
          ...raiz.filter((b) => b.kind === 'metricas'),
          ...raiz.filter((b) => b.kind !== 'encabezado' && b.kind !== 'metricas'),
        ]
      : raiz;

  const dibujar = (b: Block, profundidad: number, visitados: Set<string>): ReactNode => {
    if (visitados.has(b.id) || profundidad > 4) return null;
    const siguiente = new Set(visitados).add(b.id);
    const internos = b.children
      .map((id) => porId.get(id))
      .filter((x): x is Block => x !== undefined && x.kind !== 'navegacion')
      .map((h) => dibujar(h, profundidad + 1, siguiente));
    return (
      <HiFiBlock key={b.id} block={b} screenName={screenName} onNavigate={onNavigate}>
        {internos}
      </HiFiBlock>
    );
  };

  const menu = menuDe(screens);
  const activa = menu.some((m) => m.id === screen.id) ? screen.id : null;
  const movil = device === 'movil';
  const shell = movil
    ? menu.length >= 2
      ? 'pestanas-inferiores'
      : 'barra-superior'
    : system.appShell === 'pestanas-inferiores'
      ? 'barra-superior'
      : system.appShell;
  const vars = {
    ...systemVars(system),
    '--p-datos': system.dataFont ? `'${system.dataFont}', ui-monospace, monospace` : 'var(--p-cuerpo)',
  } as CSSProperties;

  const item = (m: Destino) => (
    <button
      key={m.id}
      type="button"
      className={m.id === activa ? 'v-activa' : ''}
      aria-current={m.id === activa ? 'page' : undefined}
      onClick={() => onNavigate(m.id)}
    >
      {m.name}
    </button>
  );
  const marca = (
    <span className="v-hf-logo">
      <span className="v-hf-marca" aria-hidden="true" />
      <span className="v-hf-app-nombre">{system.appName}</span>
    </span>
  );

  return (
    <div
      className={[
        'v-hf',
        `v-hf--${device}`,
        `v-hf--${shell}`,
        `v-hf--sup-${system.surface}`,
        `v-hf--fondo-${system.backdrop}`,
        `v-hf--${system.density}`,
      ].join(' ')}
      style={vars}
    >
      {shell === 'barra-lateral' && (
        <aside className="v-hf-lateral">
          {marca}
          <nav className="v-hf-menu" aria-label={`Menú de ${system.appName}`}>
            {menu.map(item)}
          </nav>
          <span className="v-hf-usuario" aria-hidden="true">
            <span className="v-hf-avatar" />
            <span>{screen.visibleToRoles[0]}</span>
          </span>
        </aside>
      )}
      <div className="v-hf-marco">
        {shell !== 'barra-lateral' && (
          <header className="v-hf-app">
            {marca}
            {shell === 'barra-superior' && !movil && (
              <nav className="v-hf-menu v-hf-menu--fila" aria-label={`Menú de ${system.appName}`}>
                {menu.map(item)}
              </nav>
            )}
            <span className="v-hf-avatar" aria-hidden="true" />
          </header>
        )}
        <div className={`v-hf-cuerpo${patron ? ` v-hf-patron--${patron}` : ''}`}>
          {agruparBotones(ordenados).map((g) =>
            Array.isArray(g) ? (
              <div key={g[0]!.id} className="v-hf-acciones">
                {g.map((b) => dibujar(b, 0, new Set()))}
              </div>
            ) : (
              dibujar(g, 0, new Set())
            ),
          )}
        </div>
        {shell === 'pestanas-inferiores' && (
          <nav className="v-hf-pestanas" aria-label={`Menú de ${system.appName}`}>
            {menu.slice(0, 4).map(item)}
          </nav>
        )}
      </div>
    </div>
  );
}

function HiFiBlock({
  block: b,
  children,
  screenName,
  onNavigate,
}: {
  block: Block;
  children: ReactNode;
  screenName(id: string): string;
  onNavigate(id: string): void;
}) {
  const texto = b.text ?? b.label;
  const destino = b.navigatesTo;
  const ir = destino
    ? {
        onClick: () => onNavigate(destino),
        title: `Lleva a «${screenName(destino)}»`,
        'data-navega': 'true',
      }
    : {};
  const tieneHijos = Array.isArray(children) ? children.some(Boolean) : Boolean(children);

  switch (b.kind) {
    case 'encabezado':
      return (
        <div className="v-hf-encabezado">
          <h2>{texto}</h2>
          {tieneHijos && <div className="v-hf-fila">{children}</div>}
        </div>
      );
    case 'boton':
      return (
        <button
          type="button"
          className={`v-hf-boton v-hf-boton--${b.variant ?? 'secundario'}`}
          {...ir}
          {...(destino ? {} : { tabIndex: -1 })}
        >
          {texto}
        </button>
      );
    case 'texto':
      return <p className="v-hf-texto">{texto}</p>;
    case 'metricas':
      return (
        <div className="v-hf-metricas" role="group" aria-label={b.label}>
          {(b.metrics.length > 0 ? b.metrics : [{ label: b.label, value: '—', tone: 'neutro' as const }]).map(
            (m) => (
              <div key={m.label} className={`v-hf-metrica v-hf-metrica--${m.tone}`}>
                <span className="v-hf-metrica-valor">{m.value}</span>
                <span className="v-hf-metrica-nombre">{m.label}</span>
              </div>
            ),
          )}
          {children}
        </div>
      );
    case 'fichas':
      return (
        <div className="v-hf-fichas" role="list" aria-label={b.label}>
          {b.cards.map((c, i) => {
            const contenido = (
              <>
                {(c.code || c.badge) && (
                  <span className="v-hf-ficha-cab">
                    {c.code && <span className="v-hf-codigo">{c.code}</span>}
                    {c.badge && <Etiqueta tono={c.badge.tone}>{c.badge.text}</Etiqueta>}
                  </span>
                )}
                {c.icon && (
                  <span className="v-hf-ficha-icono" aria-hidden="true">
                    {c.icon}
                  </span>
                )}
                <span className="v-hf-ficha-titulo">{c.title}</span>
                {c.subtitle && <span className="v-hf-ficha-sub">{c.subtitle}</span>}
              </>
            );
            return destino ? (
              <button key={`${c.title}-${i}`} type="button" role="listitem" className="v-hf-ficha" {...ir}>
                {contenido}
              </button>
            ) : (
              <div key={`${c.title}-${i}`} role="listitem" className="v-hf-ficha">
                {contenido}
              </div>
            );
          })}
          {b.cards.length === 0 && <p className="v-hf-apagado">{b.label}</p>}
          {children}
        </div>
      );
    case 'formulario':
      return (
        <form className="v-hf-tarjeta v-hf-form" onSubmit={(e) => e.preventDefault()}>
          {b.text && <p className="v-hf-texto">{b.text}</p>}
          {b.fields.length > 0
            ? b.fields.map((f) => (
                <label key={f.label} className="v-hf-campo">
                  <span>{f.label}</span>
                  {f.kind === 'casilla' ? (
                    <span className="v-hf-casilla">
                      <i aria-hidden="true" /> {f.example ?? f.label}
                    </span>
                  ) : (
                    <span className={`v-hf-input${f.kind === 'area' ? ' v-hf-input--area' : ''}`}>
                      {f.example ?? ''}
                      {f.kind === 'seleccion' && <em aria-hidden="true">▾</em>}
                    </span>
                  )}
                </label>
              ))
            : !tieneHijos && <p className="v-hf-texto v-hf-apagado">{b.label}</p>}
          {children}
        </form>
      );
    case 'tabla': {
      const columnaEstado = b.columns.map((c) => /estado|situaci|status/i.test(c));
      return b.columns.length > 0 ? (
        <div className="v-hf-tarjeta v-hf-tabla-caja">
          <table className="v-hf-tabla">
            <thead>
              <tr>
                {b.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((fila, i) => (
                <tr
                  key={i}
                  {...(destino && i === 0 ? { ...ir, tabIndex: 0 } : {})}
                >
                  {fila.map((celda, j) => {
                    const tono = toneOf(celda);
                    return (
                      <td key={j} className={PARECE_CODIGO.test(celda) ? 'v-hf-dato' : undefined}>
                        {tono && (columnaEstado[j] || celda.length <= 20) ? (
                          <Etiqueta tono={tono}>{celda}</Etiqueta>
                        ) : (
                          celda
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="v-hf-tarjeta">
          <p className="v-hf-apagado">{b.label}</p>
        </div>
      );
    }
    case 'lista':
    case 'navegacion':
      return (
        <ul className="v-hf-lista" aria-label={b.label}>
          {(b.items.length > 0 ? b.items : [b.label]).map((it, i) => {
            const tono = toneOf(it.split(/ · | — | - /).at(-1) ?? '');
            return (
              <li key={`${it}-${i}`}>
                {destino ? (
                  <button type="button" {...ir}>
                    {it}
                  </button>
                ) : (
                  <span>{it}</span>
                )}
                {tono && <i className={`v-hf-punto v-hf-punto--${tono}`} aria-hidden="true" />}
              </li>
            );
          })}
          {children}
        </ul>
      );
    case 'tarjeta':
      return (
        <div className="v-hf-tarjeta">
          <h3>{b.text ?? b.label}</h3>
          {b.items.length > 0 && (
            <dl className="v-hf-datos">
              {b.items.map((it) => {
                const [k, ...resto] = it.split(/:\s+/);
                return resto.length > 0 ? (
                  <div key={it}>
                    <dt>{k}</dt>
                    <dd className={PARECE_CODIGO.test(resto.join(': ')) ? 'v-hf-dato' : undefined}>
                      {resto.join(': ')}
                    </dd>
                  </div>
                ) : (
                  <div key={it}>
                    <dd>{it}</dd>
                  </div>
                );
              })}
            </dl>
          )}
          {children}
          {destino && (
            <button type="button" className="v-hf-enlace" {...ir}>
              Abrir →
            </button>
          )}
        </div>
      );
    case 'grafico':
      return (
        <div className="v-hf-tarjeta">
          <h3>{texto}</h3>
          <div className="v-hf-barras" aria-hidden="true">
            {[60, 85, 45, 70, 95, 55].map((h, i) => (
              <i key={i} style={{ height: `${h}%` }} />
            ))}
          </div>
        </div>
      );
    case 'modal':
      return (
        <div className="v-hf-modal" role="note" aria-label={`Diálogo: ${b.label}`}>
          <span className="v-hf-modal-rotulo">Diálogo</span>
          <p>{texto}</p>
          {children}
        </div>
      );
  }
}
