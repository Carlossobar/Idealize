import type { UxSpec } from '@idealize/schemas';

export const NODE_W = 176;
export const NODE_H = 52;
const GAP_X = 96;
const GAP_Y = 28;
const MARGEN = 24;

export interface NavNode {
  id: string;
  name: string;
  route: string;
  x: number;
  y: number;
  entry: boolean;
}

export interface NavEdge {
  from: string;
  to: string;
  trigger: string;
  path: string;
  label: { x: number; y: number };
}

/**
 * Mapa de navegación por niveles: la pantalla de entrada a la izquierda y
 * cada pantalla en la columna de su distancia mínima desde ella (BFS). Las
 * que no se alcanzan desde la entrada van en una última columna, para que se
 * vean y no queden escondidas.
 */
export function layoutNavigation(spec: UxSpec) {
  const ids = spec.screens.map((s) => s.id);
  const nivel = new Map<string, number>();
  const entrada = ids.includes(spec.entryScreenId) ? spec.entryScreenId : ids[0];
  if (entrada !== undefined) {
    nivel.set(entrada, 0);
    const cola = [entrada];
    while (cola.length > 0) {
      const actual = cola.shift()!;
      for (const arista of spec.navigation) {
        if (arista.fromScreenId !== actual || nivel.has(arista.toScreenId) || !ids.includes(arista.toScreenId)) continue;
        nivel.set(arista.toScreenId, nivel.get(actual)! + 1);
        cola.push(arista.toScreenId);
      }
    }
  }
  const maximo = Math.max(0, ...nivel.values());
  const sueltas = ids.filter((id) => !nivel.has(id));
  for (const id of sueltas) nivel.set(id, maximo + 1);

  const columnas = new Map<number, string[]>();
  for (const id of ids) columnas.set(nivel.get(id)!, [...(columnas.get(nivel.get(id)!) ?? []), id]);
  const filasMax = Math.max(1, ...[...columnas.values()].map((c) => c.length));
  const alto = MARGEN * 2 + filasMax * NODE_H + (filasMax - 1) * GAP_Y;

  const nodos: NavNode[] = [];
  for (const [c, lista] of columnas) {
    const altoColumna = lista.length * NODE_H + (lista.length - 1) * GAP_Y;
    lista.forEach((id, f) => {
      const screen = spec.screens.find((s) => s.id === id)!;
      nodos.push({
        id,
        name: screen.name,
        route: screen.route,
        x: MARGEN + c * (NODE_W + GAP_X),
        y: (alto - altoColumna) / 2 + f * (NODE_H + GAP_Y),
        entry: id === entrada,
      });
    });
  }
  const porId = new Map(nodos.map((n) => [n.id, n]));
  const columnasTotales = Math.max(...[...columnas.keys()], 0) + 1;
  const ancho = MARGEN * 2 + columnasTotales * NODE_W + (columnasTotales - 1) * GAP_X;

  const aristas: NavEdge[] = spec.navigation.flatMap((a) => {
    const desde = porId.get(a.fromScreenId);
    const hacia = porId.get(a.toScreenId);
    if (!desde || !hacia || desde === hacia) return [];
    const adelante = hacia.x > desde.x;
    const x1 = adelante ? desde.x + NODE_W : desde.x;
    const x2 = adelante ? hacia.x : hacia.x + NODE_W;
    const y1 = desde.y + NODE_H / 2;
    const y2 = hacia.y + NODE_H / 2;
    if (hacia.x === desde.x) {
      // Misma columna: la curva sale y vuelve por la derecha.
      const xr = desde.x + NODE_W;
      return [{ from: a.fromScreenId, to: a.toScreenId, trigger: a.trigger, path: `M ${xr} ${y1} C ${xr + 60} ${y1}, ${xr + 60} ${y2}, ${xr} ${y2}`, label: { x: xr + 45, y: (y1 + y2) / 2 } }];
    }
    const dx = (x2 - x1) / 2;
    return [
      {
        from: a.fromScreenId,
        to: a.toScreenId,
        trigger: a.trigger,
        path: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        label: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 },
      },
    ];
  });

  return { nodes: nodos, edges: aristas, width: ancho, height: alto };
}
