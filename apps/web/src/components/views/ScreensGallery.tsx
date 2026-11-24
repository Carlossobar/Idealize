import { useState, type ReactNode } from 'react';
import type { ApiSpec, DataModel, Screen, UxSpec } from '@idealize/schemas';
import { Icon } from './icons';
import { Segmented } from './shared';
import { NavigationMap, ScreenSheet, dosDigitos, useFitWidth } from './screen-parts';
import { FrontendPrototype } from './FrontendPrototype';
import { Wireframe, type Device } from './Wireframe';
import './views.css';

type Modo = 'todos' | Device;


/**
 * Las pantallas que propone A4. Con sistema visual, el prototipo de alta
 * fidelidad va primero y grande ({@link FrontendPrototype}). Las propuestas
 * anteriores al sistema visual solo tienen wireframe: se ven en marcos de
 * navegador, tablet y teléfono, juntos o de a uno.
 */
export function ScreensGallery({
  value,
  apiSpec,
  dataModel,
  appName,
  sourceNames,
  onCite,
}: {
  value: UxSpec;
  apiSpec?: ApiSpec;
  dataModel?: DataModel;
  /** Nombre que se muestra en la barra de la app de los wireframes. */
  appName?: string;
  /** Nombres de las fuentes `[n]`, para las citas del sistema visual. */
  sourceNames?: Record<number, string>;
  onCite?: (n: number) => void;
}) {
  if (value.visualSystem) {
    return (
      <FrontendPrototype
        value={value}
        system={value.visualSystem}
        {...(apiSpec ? { apiSpec } : {})}
        {...(dataModel ? { dataModel } : {})}
        {...(sourceNames ? { sourceNames } : {})}
        {...(onCite ? { onCite } : {})}
      />
    );
  }
  return <WireframeGallery value={value} apiSpec={apiSpec} dataModel={dataModel} appName={appName ?? 'Tu app'} />;
}

function WireframeGallery({
  value,
  apiSpec,
  dataModel,
  appName,
}: {
  value: UxSpec;
  apiSpec?: ApiSpec | undefined;
  dataModel?: DataModel | undefined;
  appName: string;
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
    <div className="v-raiz v-frontend">
    <section className="v-pantallas" aria-label="Pantallas del frontend">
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

        <DeviceStage
          screen={elegida}
          modo={modo}
          appName={appName}
          render={(device) => <Wireframe screen={elegida} device={device} appName={appName} />}
        />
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
    </div>
  );
}

const BASE = { todos: 760, desktop: 700, tablet: 440, movil: 260 } as const;
const ALTO = { todos: 490, desktop: 440, tablet: 560, movil: 500 } as const;

function DeviceStage({
  screen,
  modo,
  appName,
  render,
}: {
  screen: Screen;
  modo: Modo;
  appName: string;
  render(device: Device): ReactNode;
}) {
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
        {render('desktop')}
      </div>
    ),
    tablet: (
      <div className="v-dispositivo v-dispositivo--tablet">
        {render('tablet')}
      </div>
    ),
    movil: (
      <div className="v-dispositivo v-dispositivo--movil">
        {render('movil')}
      </div>
    ),
  };

  return (
    <div
      ref={ref}
      className="v-escenario"
      style={{ height: ALTO[modo] * k }}
      role="group"
      aria-label={`${screen.name} ${modo === 'todos' ? 'en escritorio, tablet y móvil' : `en ${modo}`}`}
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

