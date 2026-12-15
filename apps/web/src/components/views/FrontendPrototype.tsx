import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiSpec, DataModel, ScreenPattern, UxSpec, VisualSystem } from '@idealize/schemas';
import { Icon } from './icons';
import { Segmented } from './shared';
import { NavigationMap, ScreenSheet, dosDigitos } from './screen-parts';
import { Wireframe, type Device } from './Wireframe';
import { HiFiScreen, VisualSystemCard, useGoogleFonts } from './Prototype';

/** Tamaño de diseño de cada dispositivo; luego se escala para caber. */
const LIENZO: Record<Device, { w: number; h: number }> = {
  desktop: { w: 1180, h: 720 },
  tablet: { w: 820, h: 1000 },
  movil: { w: 390, h: 780 },
};
/** Alto máximo, en píxeles de pantalla, que ocupa el dispositivo. */
const ALTO_MAX: Record<Device, number> = { desktop: 620, tablet: 640, movil: 600 };

const PATRON: Record<ScreenPattern, string> = {
  catalogo: 'Catálogo',
  tablero: 'Tablero',
  'lista-detalle': 'Lista y detalle',
  tabla: 'Tabla',
  formulario: 'Formulario',
  ficha: 'Ficha',
  calendario: 'Calendario',
  inicio: 'Inicio',
};
const ESTRUCTURA: Record<VisualSystem['appShell'], string> = {
  'barra-lateral': 'barra lateral',
  'barra-superior': 'barra superior',
  'pestanas-inferiores': 'pestañas abajo',
};
const ESQUINAS: Record<VisualSystem['shape'], string> = {
  recta: 'esquinas rectas',
  suave: 'esquinas suaves',
  redonda: 'esquinas redondas',
};

/** Escala un lienzo para que quepa a lo ancho y sin pasarse de un alto. */
function useFit(w: number, h: number, altoMax: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(Math.min(1, altoMax / h));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => {
      const ancho = el.clientWidth;
      setK(Math.min(1, altoMax / h, ancho > 0 ? ancho / w : 1));
    };
    medir();
    if (typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(medir);
    o.observe(el);
    return () => o.disconnect();
  }, [w, h, altoMax]);
  return { ref, k };
}

/**
 * La etapa de frontend cuando A4 propuso un sistema visual: el prototipo va
 * primero y grande, en un solo dispositivo, y se recorre con clics. Arriba,
 * una franja con la identidad del producto; lo técnico (endpoints, datos,
 * mapa, wireframe) queda plegado debajo.
 */
export function FrontendPrototype({
  value,
  system,
  apiSpec,
  dataModel,
  appName,
  sourceNames,
  onCite,
}: {
  value: UxSpec;
  system: VisualSystem;
  apiSpec?: ApiSpec;
  dataModel?: DataModel;
  appName?: string;
  sourceNames?: Record<number, string>;
  onCite?: (n: number) => void;
}) {
  useGoogleFonts([system.headingFont, system.bodyFont]);
  const [elegidaId, setElegidaId] = useState(
    value.screens.some((s) => s.id === value.entryScreenId) ? value.entryScreenId : (value.screens[0]?.id ?? ''),
  );
  const [device, setDevice] = useState<Device>(system.primaryDevice === 'celular' ? 'movil' : 'desktop');
  const [estructura, setEstructura] = useState(false);
  const [sistemaAbierto, setSistemaAbierto] = useState(false);
  const [mapa, setMapa] = useState(false);
  const indice = Math.max(0, value.screens.findIndex((s) => s.id === elegidaId));
  const elegida = value.screens[indice];
  const lienzo = LIENZO[device];
  const { ref, k } = useFit(lienzo.w, lienzo.h, ALTO_MAX[device]);
  if (!elegida) return null;

  const nombrePantalla = (id: string) => value.screens.find((x) => x.id === id)?.name ?? id;
  const ir = (paso: number) => {
    const n = value.screens.length;
    setElegidaId(value.screens[(indice + paso + n) % n]!.id);
  };
  const p = system.palette;
  const navegable = elegida.blocks.some((b) => b.navigatesTo);
  const url = `${(appName ?? system.appName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'}.app${elegida.route}`;

  const contenido: ReactNode = estructura ? (
    <Wireframe screen={elegida} device={device} appName={appName ?? system.appName} />
  ) : (
    <HiFiScreen
      screen={elegida}
      screens={value.screens}
      system={system}
      device={device}
      screenName={nombrePantalla}
      onNavigate={setElegidaId}
    />
  );

  return (
    <div className="v-raiz v-frontend v-fp">
      <section className="v-fp-id" aria-label={`Identidad de ${system.appName}`}>
        <span className="v-fp-nombre" style={{ fontFamily: `'${system.headingFont}', system-ui` }}>
          {system.appName}
        </span>
        <span className="v-fp-puntos" aria-hidden="true">
          {[p.primary, p.accent, p.background, p.text, p.success].map((c, i) => (
            <i key={i} style={{ background: c.hex }} />
          ))}
        </span>
        <span className="v-fp-concepto">
          {system.concept && <b>{system.concept}</b>}
          <span>
            {system.headingFont === system.bodyFont
              ? system.headingFont
              : `${system.headingFont} y ${system.bodyFont}`}
            {system.dataFont ? ` · cifras en ${system.dataFont}` : ''} · {ESQUINAS[system.shape]} ·{' '}
            {ESTRUCTURA[system.appShell]}
          </span>
        </span>
        <button
          type="button"
          className="v-fp-mas"
          aria-expanded={sistemaAbierto}
          onClick={() => setSistemaAbierto((x) => !x)}
        >
          Sistema visual y por qué
          <Icon name={sistemaAbierto ? 'menos' : 'mas'} size={14} />
        </button>
      </section>
      {sistemaAbierto && (
        <VisualSystemCard
          system={system}
          {...(sourceNames ? { sourceNames } : {})}
          {...(onCite ? { onCite } : {})}
        />
      )}

      <section className="v-fp-escena" aria-label="Prototipo navegable">
        <div className="v-fp-barra">
          <nav className="v-fp-pills" aria-label="Pantallas">
            {value.screens.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={s.id === elegida.id ? 'v-activa' : ''}
                aria-current={s.id === elegida.id ? 'true' : undefined}
                onClick={() => setElegidaId(s.id)}
              >
                <span className="v-mono">{dosDigitos(i + 1)}</span>
                {s.name}
              </button>
            ))}
          </nav>
          <Segmented<Device>
            label="Dispositivo"
            value={device}
            onChange={setDevice}
            options={[
              { value: 'desktop', label: 'Escritorio', icon: 'escritorio' },
              { value: 'tablet', label: 'Tablet', icon: 'tablet' },
              { value: 'movil', label: 'Celular', icon: 'movil' },
            ]}
          />
        </div>

        <div
          ref={ref}
          className="v-fp-lienzo"
          style={{ height: lienzo.h * k }}
          role="group"
          aria-label={`${elegida.name} en ${device === 'desktop' ? 'escritorio' : device === 'movil' ? 'celular' : 'tablet'}`}
        >
          <div
            className={`v-fp-dispositivo v-fp-dispositivo--${device}`}
            style={{ width: lienzo.w, height: lienzo.h, transform: `scale(${k})` }}
          >
            {device === 'desktop' && (
              <div className="v-navegador-barra" aria-hidden="true">
                <span className="v-semaforo" />
                <span className="v-semaforo" />
                <span className="v-semaforo" />
                <span className="v-mono v-url">{url}</span>
              </div>
            )}
            <div className="v-fp-pantalla">{contenido}</div>
          </div>
        </div>

        <div className="v-fp-pie">
          <span className="v-mono v-acento">{dosDigitos(indice + 1)}</span>
          <b>{elegida.name}</b>
          <span className="v-apagado">
            {elegida.visibleToRoles.join(', ')}
            {elegida.pattern ? ` · ${PATRON[elegida.pattern]}` : ''}
          </span>
          {navegable && !estructura && (
            <span className="v-fp-pista">Los elementos marcados llevan a otra pantalla.</span>
          )}
          <span className="v-fp-flechas">
            <button type="button" aria-label="Pantalla anterior" onClick={() => ir(-1)}>
              ‹
            </button>
            <button type="button" aria-label="Pantalla siguiente" onClick={() => ir(1)}>
              ›
            </button>
          </span>
        </div>
      </section>

      <div className="v-fp-plegados">
        <details className="v-fp-detalle">
          <summary>Endpoints y datos de esta pantalla</summary>
          <ScreenSheet screen={elegida} numero={indice + 1} apiSpec={apiSpec} dataModel={dataModel} />
        </details>
        <div className="v-fp-acciones">
          {value.navigation.length > 0 && (
            <button type="button" className="v-boton-borde" onClick={() => setMapa(true)}>
              <Icon name="mapa" size={15} />
              Mapa de navegación
            </button>
          )}
          <button
            type="button"
            className="v-boton-borde"
            aria-pressed={estructura}
            onClick={() => setEstructura((x) => !x)}
          >
            <Icon name="capas" size={15} />
            {estructura ? 'Ver el diseño' : 'Ver estructura (wireframe)'}
          </button>
        </div>
      </div>

      {mapa && (
        <NavigationMap
          value={value}
          onClose={() => setMapa(false)}
          onPick={(id) => {
            setElegidaId(id);
            setMapa(false);
          }}
        />
      )}
    </div>
  );
}
