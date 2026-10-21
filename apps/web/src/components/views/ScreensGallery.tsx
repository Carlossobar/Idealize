import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiSpec, DataModel, Screen, UxSpec } from '@idealize/schemas';
import { Icon } from './icons';
import { NODE_H, NODE_W, layoutNavigation } from './nav-layout';
import { Chip, MethodBadge, Segmented } from './shared';
import { Wireframe, type Device } from './Wireframe';
import './views.css';

type Modo = 'todos' | Device;

const dosDigitos = (n: number) => String(n).padStart(2, '0');

/**
 * Las pantallas que propone A4, dibujadas como wireframes dentro de marcos de
 * dispositivo (desktop-06): navegador, tablet y teléfono, juntos o de a uno.
 */
export function ScreensGallery({
  value,
  apiSpec,
  dataModel,
  appName = 'Tu app',
}: {
  value: UxSpec;
  apiSpec?: ApiSpec;
  dataModel?: DataModel;
  /** Nombre que se muestra en la barra de la app de los wireframes. */
  appName?: string;
}) {
  const [elegidaId, setElegidaId] = useState(
    value.screens.some((s) => s.id === value.entryScreenId) ? value.entryScreenId : (value.screens[0]?.id ?? ''),
  );
  const [modo, setModo] = useState<Modo>('todos');
  const [mapa, setMapa] = useState(false);
  const indice = Math.max(0, value.screens.findIndex((s) => s.id === elegidaId));
  const elegida = value.screens[indice];
  if (!elegida) return null;

  return (
    <section className="v-raiz v-pantallas" aria-label="Pantallas del frontend">
      <aside className="v-pantallas-lista" aria-label="Lista de pantallas">
        <h4>
          Pantallas <span className="v-apagado">{value.screens.length}</span>
        </h4>
        <ol>
          {value.screens.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                className={`v-pantalla-item${s.id === elegida.id ? ' v-activa' : ''}`}
                aria-current={s.id === elegida.id ? 'true' : undefined}
                onClick={() => setElegidaId(s.id)}
              >
                <span className="v-mono v-pantalla-num">{dosDigitos(i + 1)}</span>
                <span className="v-pantalla-texto">
                  <span className="v-pantalla-nombre">{s.name}</span>
                  <span className="v-pantalla-meta">
                    <span className="v-mono">{s.route}</span>
                    {s.visibleToRoles.map((r) => (
                      <span key={r} className="v-chip v-chip--suave">
                        {r}
                      </span>
                    ))}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        {value.navigation.length > 0 && (
          <button type="button" className="v-boton-borde v-ancho" onClick={() => setMapa(true)}>
            <Icon name="mapa" size={15} />
            Ver mapa de navegación
          </button>
        )}
      </aside>

      <div className="v-pantallas-escenario">
        <div className="v-pantallas-selector">
          <Segmented<Modo>
            label="Formato de pantalla"
            value={modo}
            onChange={setModo}
            dark
            options={[
              { value: 'todos', label: 'Todos', icon: 'capas' },
              { value: 'movil', label: 'Móvil', icon: 'movil' },
              { value: 'tablet', label: 'Tablet', icon: 'tablet' },
              { value: 'desktop', label: 'Desktop', icon: 'escritorio' },
            ]}
          />
        </div>

        <DeviceStage screen={elegida} modo={modo} appName={appName} />

        <div className="v-pantallas-puntos" role="group" aria-label="Cambiar de pantalla">
          {value.screens.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className={i === indice ? 'v-activa' : ''}
              aria-label={`Pantalla ${i + 1}: ${s.name}`}
              aria-current={i === indice ? 'true' : undefined}
              onClick={() => setElegidaId(s.id)}
            />
          ))}
        </div>

        <ScreenSheet screen={elegida} numero={indice + 1} apiSpec={apiSpec} dataModel={dataModel} />
      </div>

      {mapa && <NavigationMap value={value} onClose={() => setMapa(false)} onPick={(id) => { setElegidaId(id); setMapa(false); }} />}
    </section>
  );
}

/** Escala un contenido de ancho fijo para que quepa en el ancho disponible. */
function useFitWidth(base: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => {
      const w = el.clientWidth;
      setK(w > 0 ? Math.min(1, w / base) : 1);
    };
    medir();
    if (typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(medir);
    o.observe(el);
    return () => o.disconnect();
  }, [base]);
  return { ref, k };
}

const BASE = { todos: 760, desktop: 700, tablet: 440, movil: 260 } as const;
const ALTO = { todos: 490, desktop: 440, tablet: 560, movil: 500 } as const;

function DeviceStage({ screen, modo, appName }: { screen: Screen; modo: Modo; appName: string }) {
  const { ref, k } = useFitWidth(BASE[modo]);
  const url = `${appName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'}.app${screen.route}`;
  const marcos: Record<Device, ReactNode> = {
    desktop: (
      <div className="v-dispositivo v-dispositivo--desktop">
        <div className="v-navegador-barra" aria-hidden="true">
          <span className="v-semaforo" />
          <span className="v-semaforo" />
          <span className="v-semaforo" />
          <span className="v-mono v-url">{url}</span>
        </div>
        <Wireframe screen={screen} device="desktop" appName={appName} />
      </div>
    ),
    tablet: (
      <div className="v-dispositivo v-dispositivo--tablet">
        <Wireframe screen={screen} device="tablet" appName={appName} />
      </div>
    ),
    movil: (
      <div className="v-dispositivo v-dispositivo--movil">
        <Wireframe screen={screen} device="movil" appName={appName} />
      </div>
    ),
  };

  return (
    <div
      ref={ref}
      className="v-escenario"
      style={{ height: ALTO[modo] * k }}
      role="img"
      aria-label={`Wireframe de ${screen.name} ${modo === 'todos' ? 'en escritorio, tablet y móvil' : `en ${modo}`}`}
    >
      <div
        className={`v-escenario-plano v-escenario--${modo}`}
        style={{ width: BASE[modo], height: ALTO[modo], transform: `scale(${k})` }}
      >
        {modo === 'todos' ? (
          <>
            <div className="v-pos-desktop">{marcos.desktop}</div>
            <div className="v-pos-tablet">{marcos.tablet}</div>
            <div className="v-pos-movil">{marcos.movil}</div>
          </>
        ) : (
          marcos[modo]
        )}
      </div>
    </div>
  );
}

function ScreenSheet({
  screen,
  numero,
  apiSpec,
  dataModel,
}: {
  screen: Screen;
  numero: number;
  apiSpec?: ApiSpec;
  dataModel?: DataModel;
}) {
  const endpoint = new Map((apiSpec?.endpoints ?? []).map((e) => [e.id, e]));
  const entidad = new Map((dataModel?.entities ?? []).map((e) => [e.id, e.tableName]));
  return (
    <div className="v-ficha-pantalla">
      <h4>
        <span className="v-mono v-acento">{dosDigitos(numero)}</span>
        <span className="v-titulo">{screen.name}</span>
        <span className="v-mono v-apagado">{screen.route}</span>
      </h4>
      <p className="v-apagado">{screen.purpose}</p>
      <dl className="v-ficha">
        {screen.consumesEndpointIds.length > 0 && (
          <div>
            <dt>Consume</dt>
            <dd className="v-chips">
              {screen.consumesEndpointIds.map((id) => {
                const e = endpoint.get(id);
                return (
                  <span key={id} className="v-chip">
                    {e ? (
                      <>
                        <MethodBadge method={e.method} size="chico" />
                        <span className="v-mono">{e.path}</span>
                      </>
                    ) : (
                      <span className="v-mono">{id}</span>
                    )}
                  </span>
                );
              })}
            </dd>
          </div>
        )}
        {screen.showsEntityIds.length > 0 && (
          <div>
            <dt>Muestra</dt>
            <dd className="v-chips">
              {screen.showsEntityIds.map((id) => (
                <Chip key={id} icon="tabla">
                  <span className="v-mono">{entidad.get(id) ?? id}</span>
                </Chip>
              ))}
            </dd>
          </div>
        )}
        <div>
          <dt>Visible para</dt>
          <dd className="v-chips">
            {screen.visibleToRoles.map((r) => (
              <Chip key={r} icon="persona">
                {r}
              </Chip>
            ))}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function NavigationMap({ value, onClose, onPick }: { value: UxSpec; onClose(): void; onPick(id: string): void }) {
  const layout = useMemo(() => layoutNavigation(value), [value]);
  const cerrar = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cerrar.current?.focus();
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onClose]);

  return (
    <div className="v-dialogo-fondo" onClick={onClose}>
      <div
        className="v-dialogo"
        role="dialog"
        aria-modal="true"
        aria-labelledby="v-mapa-titulo"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="v-dialogo-cabecera">
          <h4 id="v-mapa-titulo">Mapa de navegación</h4>
          <button ref={cerrar} type="button" className="v-icono-boton" onClick={onClose} aria-label="Cerrar mapa">
            <Icon name="cerrar" size={15} />
          </button>
        </div>
        <div className="v-mapa">
          <svg width={layout.width} height={layout.height} role="img" aria-label="Pantallas y cómo se pasa de una a otra">
            <defs>
              <marker id="v-mapa-flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 10 5 0 10z" className="v-mapa-punta" />
              </marker>
            </defs>
            {layout.edges.map((e, i) => (
              <g key={i} className="v-mapa-arista">
                <path d={e.path} fill="none" markerEnd="url(#v-mapa-flecha)" />
                <title>{e.trigger}</title>
              </g>
            ))}
            {layout.nodes.map((n) => (
              <g
                key={n.id}
                className={`v-mapa-nodo${n.entry ? ' v-mapa-nodo--entrada' : ''}`}
                transform={`translate(${n.x} ${n.y})`}
                role="button"
                tabIndex={0}
                aria-label={`Ir a ${n.name}`}
                onClick={() => onPick(n.id)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPick(n.id)}
              >
                <rect width={NODE_W} height={NODE_H} rx="10" />
                <text x="14" y="22" className="v-mapa-nombre">
                  {n.name.length > 22 ? `${n.name.slice(0, 21)}…` : n.name}
                </text>
                <text x="14" y="39" className="v-mapa-ruta">
                  {n.route}
                </text>
              </g>
            ))}
          </svg>
        </div>
        <ul className="v-mapa-transiciones">
          {value.navigation.map((a, i) => {
            const nombre = (id: string) => value.screens.find((s) => s.id === id)?.name ?? id;
            return (
              <li key={i}>
                <span className="v-fuerte">{nombre(a.fromScreenId)}</span>
                <Icon name="flecha" size={13} />
                <span className="v-fuerte">{nombre(a.toScreenId)}</span>
                <span className="v-apagado">{a.trigger}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
