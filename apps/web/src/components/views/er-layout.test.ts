import { describe, expect, it } from 'vitest';
import { isAuditRelationship, layoutDataModel } from './er-layout';
import { dataModelColaciones, todosLosModelos } from './fixtures.test-helper';

const solapan = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('layoutDataModel', () => {
  it('no superpone tarjetas en ningún modelo del golden set y todo cabe en el lienzo', () => {
    for (const modelo of todosLosModelos()) {
      const { cards, width, height } = layoutDataModel(modelo);
      expect(cards).toHaveLength(modelo.entities.length);
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i]!;
        expect(c.x + c.width).toBeLessThanOrEqual(width);
        expect(c.y + c.height).toBeLessThanOrEqual(height);
        for (let j = i + 1; j < cards.length; j++) expect(solapan(c, cards[j]!)).toBe(false);
      }
    }
  });

  it('deja las tablas referenciadas a la derecha de quien las referencia', () => {
    const { cards } = layoutDataModel(dataModelColaciones());
    const columna = (tabla: string) => cards.find((c) => c.entity.tableName === tabla)!.column;
    expect(columna('pedido')).toBeLessThan(columna('opcion_menu'));
    expect(columna('opcion_menu')).toBeLessThan(columna('dia_servicio'));
    expect(columna('pedido')).toBeLessThan(columna('colaborador'));
  });

  it('es determinista y separa las FK de trazabilidad', () => {
    const modelo = dataModelColaciones();
    expect(layoutDataModel(modelo)).toEqual(layoutDataModel(dataModelColaciones()));
    const auditoria = modelo.relationships.filter((r) => isAuditRelationship(modelo, r)).map((r) => r.foreignKeyAttributeId);
    expect(auditoria.length).toBeGreaterThan(0);
    expect(new Set(auditoria)).toEqual(new Set(['creado-por', 'actualizado-por']));
    const { edges } = layoutDataModel(modelo);
    expect(edges).toHaveLength(modelo.relationships.length);
    expect(edges.every((e) => e.path.startsWith('M '))).toBe(true);
  });
});
