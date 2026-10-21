import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const MIN = 0.3;
const MAX = 2;
const PASO = 0.15;

/**
 * Zoom y desplazamiento de un lienzo de tamaño fijo dentro de un visor.
 *
 * Se arrastra con el puntero sobre el fondo (no sobre las tarjetas, que tienen
 * su propio clic), se acerca con los botones, con Ctrl + rueda o con + y -, y
 * con las flechas se mueve sin mouse.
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
  const arrastre = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const fit = useCallback(() => {
    const el = viewport.current;
    const w = el?.clientWidth ?? 0;
    const h = el?.clientHeight ?? 0;
    // jsdom (y un visor oculto) mide cero: se queda en escala 1.
    if (w === 0 || h === 0) return setVista({ scale: 1, x: 0, y: 0 });
    const alto = top === undefined ? h : h - top - reserveBottom;
    const scale = Math.min(MAX, Math.max(MIN, Math.min(w / width, alto / height, 1)));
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

  const zoom = useCallback((delta: number) => {
    setVista((v) => {
      const el = viewport.current;
      const cx = (el?.clientWidth ?? 0) / 2;
      const cy = (el?.clientHeight ?? 0) / 2;
      const scale = Math.min(MAX, Math.max(MIN, +(v.scale + delta).toFixed(2)));
      // Acerca hacia el centro del visor, no hacia la esquina.
      const k = scale / v.scale;
      return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }, []);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? PASO : -PASO);
    };
    el.addEventListener('wheel', rueda, { passive: false });
    return () => el.removeEventListener('wheel', rueda);
  }, [zoom]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-no-pan]')) return;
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
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mover = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
    if (mover) {
      e.preventDefault();
      setVista((v) => ({ ...v, x: v.x + mover[0]!, y: v.y + mover[1]! }));
    } else if (e.key === '+' || e.key === '=') zoom(PASO);
    else if (e.key === '-') zoom(-PASO);
    else if (e.key === '0') fit();
  };

  return {
    viewport,
    scale: vista.scale,
    transform: `translate(${vista.x}px, ${vista.y}px) scale(${vista.scale})`,
    zoomIn: () => zoom(PASO),
    zoomOut: () => zoom(-PASO),
    fit,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown },
  };
}
