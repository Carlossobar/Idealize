import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApiSpec, DataModel, Screen, UxSpec } from '@idealize/schemas';
import { Icon } from './icons';
import { NODE_H, NODE_W, layoutNavigation } from './nav-layout';
import { Chip, MethodBadge } from './shared';

export const dosDigitos = (n: number) => String(n).padStart(2, '0');

/** Escala un contenido de ancho fijo para que quepa en el ancho disponible. */
export function useFitWidth(base: number) {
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

export function ScreenSheet({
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

export function NavigationMap({ value, onClose, onPick }: { value: UxSpec; onClose(): void; onPick(id: string): void }) {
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
