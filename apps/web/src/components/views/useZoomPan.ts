import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

const MIN = 0.3;
const MAX = 2.5;
/** Botones y teclado: cada paso multiplica por lo mismo, así se siente igual a cualquier escala. */
const PASO = 1.2;
/** Doble clic en el fondo: acerca bastante más que un paso, hacia donde se hizo clic. */
const DOBLE_CLIC = 1.6;
/**
 * Sensibilidad de la rueda con Ctrl y del pinch del trackpad, por píxel de
 * desplazamiento. Un pinch manda decenas de eventos chicos y una rueda de
 * mouse pocos grandes: con un factor proporcional al delta, los dos se sienten
 * parecidos (una muesca de rueda ≈ un paso de botón).
 */
const SENSIBILIDAD = 0.0035;
/** Tope por evento, para que una muesca de rueda muy rápida no salte de golpe. */
const DELTA_MAX = 50;

const limitar = (scale: number) => Math.min(MAX, Math.max(MIN, scale));

/** Píxeles de un evento de rueda, sea cual sea su unidad. */
function pixeles(e: WheelEvent): number {
  if (e.deltaMode === 1) return e.deltaY * 16;
  if (e.deltaMode === 2) return e.deltaY * 400;
  return e.deltaY;
}

/** Evento de gesto de Safari (pinch en el trackpad); no está en los tipos del DOM. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };

/**
 * Zoom y desplazamiento de un lienzo de tamaño fijo dentro de un visor.
 *
 * - Se arrastra con el puntero sobre el fondo (no sobre las tarjetas, que
 *   tienen su propio clic).
 * - Pinch en el trackpad o Ctrl/⌘ + rueda acercan hacia donde está el
 *   puntero, de forma continua. La rueda sola sigue desplazando la página: el
 *   diagrama vive dentro del hilo del chat y no debe atraparla.
 * - Doble clic en el fondo acerca hacia ese punto.
 * - Botones y teclado (+, -, 0 y flechas) acercan hacia el centro, con una
 *   transición corta para no perder la orientación.
 */
export function useZoomPan(
  width: number,
  height: number,
  /** Alinea arriba (con este margen) y deja `reserveBottom` libre, p. ej. para una leyenda. */
  opciones: { top?: number; reserveBottom?: number } = {},
) {
  const { top, reserveBottom = 0 } = opciones;
  const viewport = useRef<HTMLDivElement>(null);
  const [vista, setVista] = useState({ scale: 1, x: 0, y: 0 });
  /** Transición suave solo para los saltos discretos; el pinch y el arrastre siguen al dedo. */
  const [animando, setAnimando] = useState(false);
  const arrastre = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const gesto = useRef<number>(1);

  const fit = useCallback(() => {
    const el = viewport.current;
    const w = el?.clientWidth ?? 0;
    const h = el?.clientHeight ?? 0;
    // jsdom (y un visor oculto) mide cero: se queda en escala 1.
    if (w === 0 || h === 0) return setVista({ scale: 1, x: 0, y: 0 });
    const alto = top === undefined ? h : h - top - reserveBottom;
    const scale = limitar(Math.min(w / width, alto / height, 1));
    const y = top === undefined ? (h - height * scale) / 2 : top;
    setVista({ scale, x: (w - width * scale) / 2, y });
  }, [width, height, top, reserveBottom]);

  useEffect(() => {
    fit();
    const el = viewport.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observador = new ResizeObserver(() => fit());
    observador.observe(el);
    return () => observador.disconnect();
  }, [fit]);

  /**
   * Escala a `scale` dejando quieto el punto (px, py) del visor: lo que está
   * bajo el puntero sigue bajo el puntero. Sin punto, el centro del visor.
   */
  const zoomA = useCallback((calcular: (actual: number) => number, punto?: { x: number; y: number }) => {
    setVista((v) => {
      const el = viewport.current;
      const px = punto?.x ?? (el?.clientWidth ?? 0) / 2;
      const py = punto?.y ?? (el?.clientHeight ?? 0) / 2;
      const scale = limitar(calcular(v.scale));
      if (scale === v.scale) return v;
      const k = scale / v.scale;
      return { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });
  }, []);

  /** Punto del evento relativo al visor. */
  const local = (clientX: number, clientY: number) => {
    const r = viewport.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };

  const paso = useCallback(
    (factor: number, punto?: { x: number; y: number }) => {
      setAnimando(true);
      zoomA((s) => s * factor, punto);
    },
    [zoomA],
  );

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;

    // Ctrl/⌘ + rueda, y el pinch del trackpad en Chrome y Firefox (llega como rueda con ctrlKey).
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = Math.max(-DELTA_MAX, Math.min(DELTA_MAX, pixeles(e)));
      setAnimando(false);
      zoomA((s) => s * Math.exp(-delta * SENSIBILIDAD), local(e.clientX, e.clientY));
    };

    // Pinch en Safari: `scale` es acumulado desde el inicio del gesto.
    const inicioGesto = (e: Event) => {
      e.preventDefault();
      gesto.current = 1;
      setAnimando(false);
    };
    const cambioGesto = (e: Event) => {
      e.preventDefault();
      const g = e as GestureEvent;
      const relativo = g.scale / gesto.current;
      gesto.current = g.scale;
      zoomA((s) => s * relativo, local(g.clientX, g.clientY));
    };

    el.addEventListener('wheel', rueda, { passive: false });
    el.addEventListener('gesturestart', inicioGesto);
    el.addEventListener('gesturechange', cambioGesto);
    el.addEventListener('gestureend', inicioGesto);
    return () => {
      el.removeEventListener('wheel', rueda);
      el.removeEventListener('gesturestart', inicioGesto);
      el.removeEventListener('gesturechange', cambioGesto);
      el.removeEventListener('gestureend', inicioGesto);
    };
  }, [zoomA]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-no-pan]')) return;
    setAnimando(false);
    arrastre.current = { x: e.clientX, y: e.clientY, ox: vista.x, oy: vista.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const a = arrastre.current;
    if (!a) return;
    setVista((v) => ({ ...v, x: a.ox + e.clientX - a.x, y: a.oy + e.clientY - a.y }));
  };
  const onPointerUp = () => {
    arrastre.current = null;
  };
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-no-pan]')) return;
    paso(DOBLE_CLIC, local(e.clientX, e.clientY));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mover = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
    if (mover) {
      e.preventDefault();
      setAnimando(true);
      setVista((v) => ({ ...v, x: v.x + mover[0]!, y: v.y + mover[1]! }));
    } else if (e.key === '+' || e.key === '=') paso(PASO);
    else if (e.key === '-') paso(1 / PASO);
    else if (e.key === '0') {
      setAnimando(true);
      fit();
    }
  };

  return {
    viewport,
    scale: vista.scale,
    transform: `translate(${vista.x}px, ${vista.y}px) scale(${vista.scale})`,
    /** Transición para el plano: suave en los saltos discretos, nula mientras se sigue al dedo. */
    transition: animando ? 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none',
    zoomIn: () => paso(PASO),
    zoomOut: () => paso(1 / PASO),
    fit: () => {
      setAnimando(true);
      fit();
    },
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown, onDoubleClick },
  };
}
