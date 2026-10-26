import type { DataModel, Entity, Relationship } from '@idealize/schemas';

/**
 * Disposición del diagrama entidad-relación.
 *
 * Determinista a propósito: el mismo modelo se dibuja siempre igual, así dos
 * personas que revisan la etapa ven lo mismo y un cambio en el modelo se nota
 * en el diagrama, no en un reacomodo al azar.
 *
 * - Columnas por dependencia: una tabla queda a la izquierda de las tablas
 *   que referencia (su columna es el camino de FKs más largo que sale de
 *   ella). Las FK de trazabilidad (creado_por, actualizado_por…) no cuentan:
 *   casi todas las tablas apuntan a la de usuarios y aplastarían el diagrama.
 * - Dentro de una columna, cada tabla se ordena por la posición media de las
 *   tablas que referencia (baricentro) y, si empata, por el orden del modelo.
 * - Las alturas salen del número de columnas, así que nada se solapa.
 */
export const CARD_WIDTH = 264;
export const HEADER_HEIGHT = 56;
export const ROW_HEIGHT = 30;
const CARD_PADDING = 8;
const COLUMN_GAP = 150;
const ROW_GAP = 56;
export const MARGIN = 48;

const TRAZABILIDAD = /^(creado|actualizado|modificado|eliminado|borrado|created|updated|modified|deleted)_(por|by)$/;

export interface CardBox {
  entity: Entity;
  x: number;
  y: number;
  width: number;
  height: number;
  column: number;
}

export interface EdgeEnd {
  x: number;
  y: number;
  /** Hacia dónde sale la línea desde la tarjeta: -1 izquierda, 1 derecha. */
  side: -1 | 1;
}

export interface ErEdge {
  relationship: Relationship;
  /** FK de auditoría: se dibuja tenue y sin etiqueta. */
  audit: boolean;
  path: string;
  from: EdgeEnd;
  to: EdgeEnd;
  label: { x: number; y: number };
  manyAtFrom: boolean;
  manyAtTo: boolean;
}

export interface ErLayout {
  cards: CardBox[];
  edges: ErEdge[];
  width: number;
  height: number;
}

export const cardHeight = (entity: Entity) =>
  HEADER_HEIGHT + entity.attributes.length * ROW_HEIGHT + CARD_PADDING;

export function isAuditRelationship(model: DataModel, r: Relationship): boolean {
  const desde = model.entities.find((e) => e.id === r.fromEntityId);
  const fk = desde?.attributes.find((a) => a.id === r.foreignKeyAttributeId);
  return fk !== undefined && TRAZABILIDAD.test(fk.name);
}

/** Centro vertical de la fila de un atributo, relativo a la tarjeta. */
export function rowCenter(entity: Entity, attributeId: string | null): number {
  const index = attributeId === null ? -1 : entity.attributes.findIndex((a) => a.id === attributeId);
  if (index === -1) return HEADER_HEIGHT / 2;
  return HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2;
}

function columnas(model: DataModel): Map<string, number> {
  const salientes = new Map<string, string[]>(model.entities.map((e) => [e.id, []]));
  for (const r of model.relationships) {
    if (r.fromEntityId === r.toEntityId || isAuditRelationship(model, r)) continue;
    if (!salientes.has(r.toEntityId)) continue;
    salientes.get(r.fromEntityId)?.push(r.toEntityId);
  }
  const memo = new Map<string, number>();
  const visitando = new Set<string>();
  const profundidad = (id: string): number => {
    const conocida = memo.get(id);
    if (conocida !== undefined) return conocida;
    // Un ciclo de FKs no agrega profundidad: se corta en la tabla repetida.
    if (visitando.has(id)) return 0;
    visitando.add(id);
    const hijos = salientes.get(id) ?? [];
    const valor = hijos.length === 0 ? 0 : 1 + Math.max(...hijos.map(profundidad));
    visitando.delete(id);
    memo.set(id, valor);
    return valor;
  };
  return new Map(model.entities.map((e) => [e.id, profundidad(e.id)]));
}

export function layoutDataModel(model: DataModel): ErLayout {
  const profundidad = columnas(model);
  const maxima = Math.max(0, ...profundidad.values());
  const orden = new Map(model.entities.map((e, i) => [e.id, i]));

  // Columna visual: las más profundas (las que más referencian) a la izquierda.
  const porColumna: Entity[][] = Array.from({ length: maxima + 1 }, () => []);
  for (const e of model.entities) porColumna[maxima - (profundidad.get(e.id) ?? 0)]!.push(e);

  const posicion = new Map<string, number>();
  // De derecha a izquierda: las referenciadas ya tienen posición cuando se ordena a quien las apunta.
  for (let c = porColumna.length - 1; c >= 0; c--) {
    const columna = porColumna[c]!;
    const peso = (e: Entity) => {
      const destinos = model.relationships
        .filter((r) => r.fromEntityId === e.id && r.toEntityId !== e.id && posicion.has(r.toEntityId))
        .map((r) => posicion.get(r.toEntityId)!);
      return destinos.length === 0 ? Number.POSITIVE_INFINITY : destinos.reduce((a, b) => a + b, 0) / destinos.length;
    };
    columna.sort((a, b) => {
      const diferencia = peso(a) - peso(b);
      return Number.isFinite(diferencia) && diferencia !== 0 ? diferencia : orden.get(a.id)! - orden.get(b.id)!;
    });
    columna.forEach((e, i) => posicion.set(e.id, i));
  }

  const altoColumna = porColumna.map((col) =>
    col.reduce((total, e, i) => total + cardHeight(e) + (i > 0 ? ROW_GAP : 0), 0),
  );
  const alto = Math.max(...altoColumna, 0);

  const cards: CardBox[] = [];
  porColumna.forEach((col, c) => {
    let y = MARGIN + (alto - altoColumna[c]!) / 2;
    for (const entity of col) {
      const height = cardHeight(entity);
      cards.push({ entity, x: MARGIN + c * (CARD_WIDTH + COLUMN_GAP), y, width: CARD_WIDTH, height, column: c });
      y += height + ROW_GAP;
    }
  });

  const caja = new Map(cards.map((c) => [c.entity.id, c]));
  const edges = routeEdges(model, caja);
  const width = MARGIN * 2 + porColumna.length * CARD_WIDTH + (porColumna.length - 1) * COLUMN_GAP + 40;
  return { cards, edges, width, height: alto + MARGIN * 2 };
}

function routeEdges(model: DataModel, caja: Map<string, CardBox>): ErEdge[] {
  const validas = model.relationships.filter((r) => caja.has(r.fromEntityId) && caja.has(r.toEntityId));

  // Varias líneas que cruzan el mismo pasillo entre columnas se reparten su ancho.
  const pasillo = new Map<string, number>();
  const usados = new Map<string, number>();
  const claveDe = (r: Relationship) => {
    const a = caja.get(r.fromEntityId)!;
    const b = caja.get(r.toEntityId)!;
    if (a === b) return `self-${a.entity.id}`;
    if (a.column === b.column) return `col-${a.column}`;
    return `gap-${Math.min(a.column, b.column)}`;
  };
  for (const r of validas) pasillo.set(claveDe(r), (pasillo.get(claveDe(r)) ?? 0) + 1);

  return validas.map((r) => {
    const a = caja.get(r.fromEntityId)!;
    const b = caja.get(r.toEntityId)!;
    const clave = claveDe(r);
    const total = pasillo.get(clave)!;
    const k = usados.get(clave) ?? 0;
    usados.set(clave, k + 1);

    const yA = a.y + rowCenter(a.entity, r.foreignKeyAttributeId);
    const yB = b.y + rowCenter(b.entity, b.entity.primaryKey[0] ?? null);
    const [izq, der] = r.cardinality.split(':') as [string, string];
    const base = {
      relationship: r,
      audit: isAuditRelationship(model, r),
      manyAtFrom: izq !== '1',
      manyAtTo: der !== '1',
    };

    if (a === b || a.column === b.column) {
      // Mismo lugar: la línea sale por la derecha y vuelve, como un asa.
      const x = a.x + a.width;
      const salida = x + 18 + k * 12;
      return {
        ...base,
        path: `M ${x} ${yA} H ${salida} V ${yB} H ${b.x + b.width}`,
        from: { x, y: yA, side: 1 },
        to: { x: b.x + b.width, y: yB, side: 1 },
        label: { x: salida, y: (yA + yB) / 2 },
      };
    }

    const haciaDerecha = b.column > a.column;
    const xA = haciaDerecha ? a.x + a.width : a.x;
    const xB = haciaDerecha ? b.x : b.x + b.width;
    const inicio = Math.min(xA, xB);
    const ancho = Math.abs(xB - xA);
    const medio = inicio + (ancho * (k + 1)) / (total + 1);
    return {
      ...base,
      path: `M ${xA} ${yA} H ${medio} V ${yB} H ${xB}`,
      from: { x: xA, y: yA, side: haciaDerecha ? 1 : -1 },
      to: { x: xB, y: yB, side: haciaDerecha ? -1 : 1 },
      label: { x: medio, y: (yA + yB) / 2 },
    };
  });
}

/** Trazo de la pata de gallo (muchos) o de la doble barra (uno) en un extremo. */
export function endMarker(end: EdgeEnd, many: boolean): string {
  const { x, y, side } = end;
  if (many) {
    const punta = x + side * 12;
    return `M ${punta} ${y} L ${x} ${y - 6} M ${punta} ${y} L ${x} ${y} M ${punta} ${y} L ${x} ${y + 6}`;
  }
  const b1 = x + side * 7;
  const b2 = x + side * 11;
  return `M ${b1} ${y - 6} V ${y + 6} M ${b2} ${y - 6} V ${y + 6}`;
}
