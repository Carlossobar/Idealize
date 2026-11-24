import {
  DEFAULT_ARCHITECTURE_CATALOG,
  type ArchitectureCatalogEntry,
  type ArchitectureDecision,
  type ArchitectureId,
} from '@idealize/schemas';
import type { IconName } from './icons';
import { normalize } from './shared';

/**
 * Disposición, íconos, ajuste y exportación del diagrama de arquitectura.
 *
 * `zone` y `connections` llegaron al contrato de A5 después de los primeros
 * artefactos, así que se leen a la defensiva: sin zona, el componente va a la
 * nube; sin conexiones, no se inventa ninguna flecha.
 */
export type Zone = 'externo' | 'nube' | 'computo' | 'datos';

export interface ArchComponent {
  id: string;
  name: string;
  responsibility: string;
  technology: string;
  zone: Zone;
  /** Por qué esa tecnología y dónde corre (A5 los entrega desde la versión con textos simples). */
  why?: string;
  runsOn?: string;
}

export interface ArchConnection {
  from: string;
  to: string;
  label: string;
}

const ZONAS: readonly Zone[] = ['externo', 'nube', 'computo', 'datos'];

export function readComponents(value: ArchitectureDecision): ArchComponent[] {
  const crudos = (value as { components?: unknown }).components;
  if (!Array.isArray(crudos)) return [];
  return crudos.flatMap((c) => {
    if (typeof c !== 'object' || c === null) return [];
    const o = c as Record<string, unknown>;
    if (typeof o['id'] !== 'string' || typeof o['name'] !== 'string') return [];
    const zona = typeof o['zone'] === 'string' && (ZONAS as string[]).includes(o['zone']) ? (o['zone'] as Zone) : 'nube';
    return [
      {
        id: o['id'],
        name: o['name'],
        responsibility: typeof o['responsibility'] === 'string' ? o['responsibility'] : '',
        technology: typeof o['technology'] === 'string' ? o['technology'] : '',
        zone: zona,
        why: typeof o['why'] === 'string' ? o['why'] : '',
        runsOn: typeof o['runsOn'] === 'string' ? o['runsOn'] : '',
      },
    ];
  });
}

export function readConnections(value: ArchitectureDecision, components: ArchComponent[]): ArchConnection[] {
  const crudas = (value as { connections?: unknown }).connections;
  if (!Array.isArray(crudas)) return [];
  const ids = new Set(components.map((c) => c.id));
  return crudas.flatMap((c) => {
    if (typeof c !== 'object' || c === null) return [];
    const o = c as Record<string, unknown>;
    const from = o['from'];
    const to = o['to'];
    if (typeof from !== 'string' || typeof to !== 'string' || !ids.has(from) || !ids.has(to) || from === to) return [];
    return [{ from, to, label: typeof o['label'] === 'string' ? o['label'] : '' }];
  });
}

/** Ícono por palabras clave del nombre y la tecnología; el orden de las reglas importa. */
const REGLAS_ICONO: [RegExp, IconName][] = [
  [/\b(usuario|usuarios|user|users|persona|personas|navegador del usuario)\b/, 'persona'],
  [/(clerk|entra|auth|identidad|oauth|sso|login|keycloak|cognito)/, 'escudo'],
  [/(vault|secret|secreto)/, 'llave-secreta'],
  [/(insights|monitor|telemetr|observab|grafana|prometheus|sentry|\blogs?\b)/, 'pulso'],
  [/(claude|\bllm\b|foundry|openai|anthropic|\bia\b|\bgpt|modelo de lenguaje)/, 'chispa'],
  [/(queue|\bcola\b|\bbus\b|kafka|rabbit|\bsqs\b|pub\/?sub|eventos?)/, 'bandeja'],
  [/(worker|\bjobs?\b|batch|\bcron\b|tareas?|procesador)/, 'cpu'],
  [/(postgres|\bsql\b|mysql|mongo|base de datos|database|redis|\bdb\b|almacenamiento|storage|blob)/, 'base'],
  [/(\bapi\b|backend|express|node|servidor|server|\brest\b|graphql|fastify|nest)/, 'servidor'],
  [/(\bweb\b|frontend|\bspa\b|react|app service|next|vue|angular|sitio|portal|cliente)/, 'navegador'],
];

export function iconForComponent(c: Pick<ArchComponent, 'name' | 'technology'> & { zone?: Zone }): IconName {
  const texto = normalize(`${c.name} ${c.technology}`);
  const icono = REGLAS_ICONO.find(([patron]) => patron.test(texto))?.[1] ?? 'nube';
  // Fuera del sistema, "navegador web" o algo sin pista son las personas que lo usan.
  return c.zone === 'externo' && (icono === 'navegador' || icono === 'nube') ? 'persona' : icono;
}

/** Colores fijos (no variables CSS) para que el SVG exportado se vea igual fuera de la app. */
const COLORES: Partial<Record<IconName, { ink: string; soft: string }>> = {
  base: { ink: '#2563EB', soft: '#EAF1FF' },
  bandeja: { ink: '#0F766E', soft: '#E4F5F1' },
  cpu: { ink: '#4F46E5', soft: '#EEEDFD' },
  chispa: { ink: '#D97706', soft: '#FEF3E2' },
  'llave-secreta': { ink: '#C2410C', soft: '#FDEEE6' },
  pulso: { ink: '#0891B2', soft: '#E3F6FA' },
  escudo: { ink: '#7C3AED', soft: '#F2ECFE' },
  navegador: { ink: '#0284C7', soft: '#E5F3FC' },
  persona: { ink: '#3A3A44', soft: '#F1F1EE' },
  servidor: { ink: '#4F46E5', soft: '#EEEDFD' },
};

export const iconColors = (name: IconName) => COLORES[name] ?? { ink: '#4F46E5', soft: '#EEEDFD' };

// --- Disposición ---------------------------------------------------------

export const NODE_W = 208;
export const NODE_H = 60;
const GAP_X = 60;
const GAP_Y = 84;
const PAD = 24;
const ETIQUETA = 30;
const ENTRE_ZONAS = 64;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedNode extends Rect {
  component: ArchComponent;
  icon: IconName;
}

export interface PlacedZone extends Rect {
  zone: 'externo' | 'nube' | 'computo';
  label: string;
}

export interface RoutedEdge {
  connection: ArchConnection;
  points: { x: number; y: number }[];
  label: { x: number; y: number };
}

export interface ArchLayout {
  nodes: PlacedNode[];
  zones: PlacedZone[];
  edges: RoutedEdge[];
  width: number;
  height: number;
}

/** Orden topológico por conexiones (Kahn); los empates y los ciclos respetan el orden declarado. */
export function topoOrder(components: ArchComponent[], connections: ArchConnection[]): ArchComponent[] {
  const entrantes = new Map(components.map((c) => [c.id, 0]));
  for (const k of connections) entrantes.set(k.to, (entrantes.get(k.to) ?? 0) + 1);
  const resultado: ArchComponent[] = [];
  const pendientes = [...components];
  while (pendientes.length > 0) {
    const i = pendientes.findIndex((c) => (entrantes.get(c.id) ?? 0) === 0);
    const siguiente = pendientes.splice(i === -1 ? 0 : i, 1)[0]!;
    resultado.push(siguiente);
    for (const k of connections) if (k.from === siguiente.id) entrantes.set(k.to, (entrantes.get(k.to) ?? 1) - 1);
  }
  return resultado;
}

export function layoutArchitecture(components: ArchComponent[], connections: ArchConnection[]): ArchLayout {
  const orden = topoOrder(components, connections);
  const filasNube = (['nube', 'computo', 'datos'] as const)
    .map((zona) => ({ zona, nodos: orden.filter((c) => c.zone === zona) }))
    .filter((f) => f.nodos.length > 0);
  const externos = orden.filter((c) => c.zone === 'externo');

  const anchoExterno = externos.length > 0 ? NODE_W + PAD * 2 : 0;
  const xNube = externos.length > 0 ? anchoExterno + ENTRE_ZONAS : 0;
  const anchoFila = (n: number) => n * NODE_W + (n - 1) * GAP_X;
  const interiorNube = Math.max(0, ...filasNube.map((f) => anchoFila(f.nodos.length) + (f.zona === 'computo' ? PAD * 2 : 0)));

  const nodes: PlacedNode[] = [];
  const yFila = new Map<string, number>();
  let y = ETIQUETA + PAD;
  for (const fila of filasNube) {
    const extra = fila.zona === 'computo' ? PAD : 0;
    const inicio = xNube + PAD + (interiorNube - anchoFila(fila.nodos.length)) / 2;
    const yNodos = y + extra + (fila.zona === 'computo' ? ETIQUETA - 8 : 0);
    fila.nodos.forEach((c, i) => {
      nodes.push({ component: c, icon: iconForComponent(c), x: inicio + i * (NODE_W + GAP_X), y: yNodos, width: NODE_W, height: NODE_H });
    });
    yFila.set(fila.zona, yNodos);
    y = yNodos + NODE_H + extra + GAP_Y;
  }
  const altoNube = filasNube.length > 0 ? y - GAP_Y + PAD : 0;

  // Cada externo se alinea con la fila del primer componente con que se conecta.
  const ocupados: number[] = [];
  for (const c of externos) {
    const destino = connections.find((k) => k.from === c.id || k.to === c.id);
    const otro = destino ? orden.find((o) => o.id === (destino.from === c.id ? destino.to : destino.from)) : undefined;
    let yExt = (otro && yFila.get(otro.zone)) ?? ETIQUETA + PAD;
    while (ocupados.some((o) => Math.abs(o - yExt) < NODE_H + 12)) yExt += NODE_H + 24;
    ocupados.push(yExt);
    nodes.push({ component: c, icon: iconForComponent(c), x: PAD, y: yExt, width: NODE_W, height: NODE_H });
  }
  const altoExterno = externos.length > 0 ? Math.max(...ocupados) + NODE_H + PAD : 0;
  const alto = Math.max(altoNube, altoExterno, NODE_H + ETIQUETA + PAD * 2);

  const zones: PlacedZone[] = [];
  if (externos.length > 0) zones.push({ zone: 'externo', label: 'EXTERNO', x: 0, y: 0, width: anchoExterno, height: alto });
  if (filasNube.length > 0) {
    zones.push({ zone: 'nube', label: 'NUBE', x: xNube, y: 0, width: interiorNube + PAD * 2, height: alto });
    const computo = nodes.filter((n) => n.component.zone === 'computo');
    if (computo.length > 0) {
      const minX = Math.min(...computo.map((n) => n.x)) - PAD;
      const maxX = Math.max(...computo.map((n) => n.x + n.width)) + PAD;
      const top = computo[0]!.y - ETIQUETA;
      zones.push({ zone: 'computo', label: 'CÓMPUTO', x: minX, y: top, width: maxX - minX, height: NODE_H + ETIQUETA + PAD - 8 });
    }
  }

  const porId = new Map(nodes.map((n) => [n.component.id, n]));
  const edges = connections.flatMap((k) => {
    const a = porId.get(k.from);
    const b = porId.get(k.to);
    return a && b ? [routeEdge(k, a, b)] : [];
  });

  const ancho = Math.max(...zones.map((z) => z.x + z.width), ...nodes.map((n) => n.x + n.width), 0);
  return { nodes, zones, edges, width: ancho + 2, height: alto + 2 };
}

function routeEdge(connection: ArchConnection, a: Rect, b: Rect): RoutedEdge {
  const ac = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const bc = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  let points: { x: number; y: number }[];

  const solapeY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const solapeX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  if (solapeY > a.height / 3) {
    const yy = Math.max(a.y, b.y) + solapeY / 2;
    points = bc.x > ac.x ? [{ x: a.x + a.width, y: yy }, { x: b.x, y: yy }] : [{ x: a.x, y: yy }, { x: b.x + b.width, y: yy }];
  } else if (solapeX > a.width / 3) {
    const xx = Math.max(a.x, b.x) + solapeX / 2;
    points = bc.y > ac.y ? [{ x: xx, y: a.y + a.height }, { x: xx, y: b.y }] : [{ x: xx, y: a.y }, { x: xx, y: b.y + b.height }];
  } else {
    // En L: sale de costado y entra por arriba o por abajo.
    const xSalida = bc.x > ac.x ? a.x + a.width : a.x;
    const yEntrada = bc.y > ac.y ? b.y : b.y + b.height;
    points = [{ x: xSalida, y: ac.y }, { x: bc.x, y: ac.y }, { x: bc.x, y: yEntrada }];
  }

  let mejor = 0;
  let largo = -1;
  for (let i = 0; i < points.length - 1; i++) {
    const l = Math.abs(points[i + 1]!.x - points[i]!.x) + Math.abs(points[i + 1]!.y - points[i]!.y);
    if (l > largo) {
      largo = l;
      mejor = i;
    }
  }
  const p = points[mejor]!;
  const q = points[mejor + 1]!;
  return { connection, points, label: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } };
}

export const pointsToPath = (points: { x: number; y: number }[]) =>
  points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');

// --- Ajuste ----------------------------------------------------------------

/**
 * Qué tanto encaja una arquitectura con el proyecto, de 0 a 100.
 *
 *   ajuste = 100 × (1 − promedio(|proyecto_c − catálogo_c|) / 4)
 *
 * sobre los criterios que ambos puntúan (escala 1-5, así que la distancia
 * máxima por criterio es 4). Mismo puntaje en todo da 100; los extremos
 * opuestos en todo dan 0.
 */
export function fitScore(project: Partial<Record<string, number>>, catalog: Partial<Record<string, number>>): number {
  const criterios = Object.keys(project).filter((c) => typeof project[c] === 'number' && typeof catalog[c] === 'number');
  if (criterios.length === 0) return 0;
  const distancia = criterios.reduce((s, c) => s + Math.abs(project[c]! - catalog[c]!), 0) / criterios.length;
  return Math.round(100 * (1 - distancia / 4));
}

export function catalogEntry(id: ArchitectureId): ArchitectureCatalogEntry | undefined {
  return DEFAULT_ARCHITECTURE_CATALOG.find((e) => e.id === id);
}

export const CRITERION_LABEL: Record<string, string> = {
  'cargas-asincronas': 'Cargas asíncronas',
  'escala-esperada': 'Escala esperada',
  'madurez-operacional': 'Madurez operacional',
  'sensibilidad-a-costo': 'Sensibilidad a costo',
  portabilidad: 'Portabilidad',
  'complejidad-de-dominio': 'Complejidad del dominio',
};

// --- Exportación a draw.io ------------------------------------------------------

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#xa;');

/**
 * El mismo diagrama como archivo de draw.io (mxGraph): zonas, nodos y aristas
 * en las posiciones de la vista, para seguir editándolo allá.
 */
export function toDrawio(layout: ArchLayout, title = 'Arquitectura'): string {
  const celdas: string[] = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
  const estiloZona: Record<PlacedZone['zone'], string> = {
    externo: 'rounded=1;arcSize=4;fillColor=#F7F7F5;strokeColor=#D2D2CC;verticalAlign=top;align=left;spacingLeft=10;fontColor=#74747F;fontSize=11;',
    nube: 'rounded=1;arcSize=3;fillColor=#F5F6FF;strokeColor=#C7CBF5;verticalAlign=top;align=left;spacingLeft=10;fontColor=#4F46E5;fontSize=11;',
    computo: 'rounded=1;arcSize=6;fillColor=#FFFFFF;strokeColor=#A5B4FC;verticalAlign=top;align=left;spacingLeft=10;fontColor=#4F46E5;fontSize=11;',
  };
  layout.zones.forEach((z, i) => {
    celdas.push(
      `<mxCell id="zona-${i}" value="${xml(z.label)}" style="${estiloZona[z.zone]}" vertex="1" parent="1"><mxGeometry x="${z.x}" y="${z.y}" width="${z.width}" height="${z.height}" as="geometry"/></mxCell>`,
    );
  });
  for (const n of layout.nodes) {
    const valor = `<b>${xml(n.component.name)}</b><br><font color="#74747F">${xml(n.component.technology)}</font>`;
    celdas.push(
      `<mxCell id="n-${xml(n.component.id)}" value="${xml(valor)}" style="rounded=1;arcSize=12;whiteSpace=wrap;html=1;fillColor=#FFFFFF;strokeColor=#D2D2CC;fontColor=#0E0E12;fontSize=12;" vertex="1" parent="1"><mxGeometry x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" as="geometry"/></mxCell>`,
    );
  }
  layout.edges.forEach((e, i) => {
    const intermedios = e.points.slice(1, -1).map((p) => `<mxPoint x="${p.x}" y="${p.y}"/>`).join('');
    celdas.push(
      `<mxCell id="e-${i}" value="${xml(e.connection.label)}" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;strokeColor=#3A3A44;fontSize=10;fontColor=#3A3A44;labelBackgroundColor=#FFFFFF;" edge="1" parent="1" source="n-${xml(e.connection.from)}" target="n-${xml(e.connection.to)}"><mxGeometry relative="1" as="geometry">${intermedios ? `<Array as="points">${intermedios}</Array>` : ''}</mxGeometry></mxCell>`,
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="Idealize"><diagram name="${xml(title)}" id="idealize-arquitectura"><mxGraphModel dx="${layout.width}" dy="${layout.height}" grid="1" gridSize="10" guides="1" page="0"><root>${celdas.join('')}</root></mxGraphModel></diagram></mxfile>\n`;
}
