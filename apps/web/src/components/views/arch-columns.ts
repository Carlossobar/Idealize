import type { ApiSpec, Endpoint } from '@idealize/schemas';
import type { ArchComponent, ArchConnection } from './arch-layout';
import type { JourneyStep } from './api-journey';

/**
 * El diagrama de arquitectura por columnas, en palabras de quien no es
 * técnico: quién lo usa, lo que ven, dónde se decide y dónde se guarda. Se
 * deriva de la zona de cada componente y de sus flujos, sin coordenadas de A5.
 */
export type Column = 'personas' | 'interfaz' | 'logica' | 'datos';

export const COLUMNS: { id: Column; title: string; sub: string }[] = [
  { id: 'personas', title: 'Quién lo usa', sub: 'fuera del sistema' },
  { id: 'interfaz', title: 'Lo que ven', sub: 'interfaz y entrada' },
  { id: 'logica', title: 'Dónde se decide', sub: 'el código del producto' },
  { id: 'datos', title: 'Dónde se guarda', sub: 'datos y servicios' },
];

/**
 * Columna de un componente. Lo externo que nadie llama son las personas (el
 * origen de los flujos); lo externo que el sistema llama es un servicio de
 * terceros y va con los datos y servicios.
 */
export function columnOf(c: ArchComponent, connections: ArchConnection[]): Column {
  if (c.zone === 'externo') return connections.some((k) => k.to === c.id) ? 'datos' : 'personas';
  if (c.zone === 'nube') return 'interfaz';
  if (c.zone === 'computo') return 'logica';
  return 'datos';
}

/** Servicio de terceros: externo y llamado por el sistema. Se dibuja con borde punteado. */
export const isExternalService = (c: ArchComponent, connections: ArchConnection[]) =>
  c.zone === 'externo' && connections.some((k) => k.to === c.id);

export const COL_W = 160;
export const CARD_W = 140;
export const CARD_H = 74;
const HEADER = 58;
const ROW_H = 96;

export interface PlacedCard {
  component: ArchComponent;
  column: Column;
  x: number;
  y: number;
  external: boolean;
}

export interface PlacedArrow {
  connection: ArchConnection;
  path: string;
  /** Dónde va el número del paso, si la flecha es parte del recorrido. */
  badge: { x: number; y: number };
}

export interface ColumnsLayout {
  width: number;
  height: number;
  columns: { id: Column; title: string; sub: string; x: number }[];
  cards: PlacedCard[];
  arrows: PlacedArrow[];
}

export function layoutColumns(components: ArchComponent[], connections: ArchConnection[]): ColumnsLayout {
  const porColumna = new Map<Column, ArchComponent[]>();
  for (const c of components) {
    const col = columnOf(c, connections);
    porColumna.set(col, [...(porColumna.get(col) ?? []), c]);
  }
  // Solo las columnas con algo: una columna vacía es espacio sin sentido.
  const visibles = COLUMNS.filter((c) => porColumna.has(c.id)).map((c, i) => ({ ...c, x: i * COL_W }));
  const filas = Math.max(1, ...[...porColumna.values()].map((l) => l.length));
  const cards: PlacedCard[] = visibles.flatMap((col) =>
    (porColumna.get(col.id) ?? []).map((component, fila) => ({
      component,
      column: col.id,
      x: col.x + (COL_W - CARD_W) / 2,
      y: HEADER + fila * ROW_H + 8,
      external: isExternalService(component, connections),
    })),
  );
  const porId = new Map(cards.map((c) => [c.component.id, c]));
  const arrows: PlacedArrow[] = connections.flatMap((connection) => {
    const a = porId.get(connection.from);
    const b = porId.get(connection.to);
    if (!a || !b) return [];
    return [route(a, b, connection)];
  });
  return {
    width: Math.max(1, visibles.length) * COL_W,
    height: HEADER + filas * ROW_H + 8,
    columns: visibles,
    cards,
    arrows,
  };
}

function route(a: PlacedCard, b: PlacedCard, connection: ArchConnection): PlacedArrow {
  const ya = a.y + CARD_H / 2;
  const yb = b.y + CARD_H / 2;
  if (a.x === b.x) {
    // Misma columna: de abajo hacia arriba (o al revés), por el centro.
    const x = a.x + CARD_W / 2;
    const [y1, y2] = b.y > a.y ? [a.y + CARD_H, b.y - 2] : [a.y, b.y + CARD_H + 2];
    return { connection, path: `M${x} ${y1} V${y2}`, badge: { x: x + 16, y: (y1 + y2) / 2 } };
  }
  const haciaDerecha = b.x > a.x;
  const x1 = haciaDerecha ? a.x + CARD_W : a.x;
  const x2 = haciaDerecha ? b.x - 2 : b.x + CARD_W + 2;
  const mx = (x1 + x2) / 2;
  const path = ya === yb ? `M${x1} ${ya} H${x2}` : `M${x1} ${ya} H${mx} V${yb} H${x2}`;
  const badge = ya === yb ? { x: mx, y: ya - 14 } : { x: mx, y: (ya + yb) / 2 };
  return { connection, path, badge };
}

/** Parte un nombre en hasta dos líneas que quepan en la tarjeta. */
export function wrapName(texto: string, max = 18): string[] {
  const lineas: string[] = [];
  let actual = '';
  for (const palabra of texto.split(/\s+/)) {
    if (actual === '') actual = palabra;
    else if (`${actual} ${palabra}`.length <= max) actual = `${actual} ${palabra}`;
    else {
      lineas.push(actual);
      actual = palabra;
    }
  }
  if (actual) lineas.push(actual);
  if (lineas.length <= 2) return lineas.map((l) => (l.length > max ? `${l.slice(0, max - 1)}…` : l));
  const segunda = lineas.slice(1).join(' ');
  return [lineas[0]!, segunda.length > max ? `${segunda.slice(0, max - 1)}…` : segunda];
}

export interface TripStep {
  n: number;
  connection: ArchConnection;
  what: string;
  via: string;
}

/**
 * Cómo viaja una acción por el sistema: los flujos en el orden en que se
 * recorren desde las personas, cada uno con lo que pasa en palabras. Con un
 * paso del recorrido aprobado y su endpoint, la llamada a la API lleva el
 * endpoint real y la escritura en los datos, la respuesta del sistema.
 */
export function tripSteps(
  components: ArchComponent[],
  connections: ArchConnection[],
  station?: { step: JourneyStep; endpoint: Endpoint; actor?: string; basePath: ApiSpec['basePath'] },
): TripStep[] {
  const col = new Map(components.map((c) => [c.id, columnOf(c, connections)]));
  const nombre = new Map(components.map((c) => [c.id, c.name]));
  const origenes = components.filter((c) => col.get(c.id) === 'personas').map((c) => c.id);
  const cola = origenes.length > 0 ? [...origenes] : connections.slice(0, 1).map((k) => k.from);
  const vistos = new Set<string>(cola);
  const orden: ArchConnection[] = [];
  while (cola.length > 0 && orden.length < 8) {
    const actual = cola.shift()!;
    for (const k of connections.filter((x) => x.from === actual)) {
      if (orden.length >= 8) break;
      orden.push(k);
      if (!vistos.has(k.to)) {
        vistos.add(k.to);
        cola.push(k.to);
      }
    }
  }
  let llamadaHecha = false;
  let guardadoHecho = false;
  return orden.map((k, i) => {
    const de = nombre.get(k.from) ?? k.from;
    const a = nombre.get(k.to) ?? k.to;
    let what = `${de} habla con ${a}`;
    let via = k.label;
    if (col.get(k.from) === 'personas') {
      what = station ? `${station.actor ? `${station.actor}: ` : ''}${station.step.action}` : `${de} usa ${a}`;
    } else if (col.get(k.to) === 'logica' && col.get(k.from) !== 'logica' && !llamadaHecha) {
      llamadaHecha = true;
      what = `Envía el pedido a ${a}`;
      if (station) via = `${station.endpoint.method} ${station.basePath}${station.endpoint.path}`;
    } else if (col.get(k.to) === 'datos' && components.find((c) => c.id === k.to)?.zone === 'datos' && !guardadoHecho) {
      guardadoHecho = true;
      what = station ? station.step.systemResponse : `Lee y guarda en ${a}`;
    } else if (isExternalService(components.find((c) => c.id === k.to)!, connections)) {
      what = `Usa ${a}`;
    }
    return { n: i + 1, connection: k, what, via };
  });
}
