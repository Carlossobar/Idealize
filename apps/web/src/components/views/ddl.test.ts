import { describe, expect, it } from 'vitest';
import { DataModel } from '@idealize/schemas';
import { generateDdl } from './ddl';
import { dataModelColaciones, todosLosModelos } from './fixtures.test-helper';

describe('generateDdl', () => {
  it('traduce tipos, nulabilidad, defaults, PK, FK e índices del modelo de colaciones', () => {
    const sql = generateDdl(dataModelColaciones());

    expect(sql).toContain("CREATE TYPE pedido_estado AS ENUM ('confirmado', 'cancelado');");
    expect(sql).toMatch(/CREATE TABLE pedido \(\n {2}id uuid NOT NULL,/);
    expect(sql).toContain('monto numeric(10,2) NOT NULL');
    expect(sql).toContain("estado pedido_estado NOT NULL DEFAULT 'confirmado'");
    expect(sql).toMatch(/creado_en timestamptz NOT NULL DEFAULT now\(\)/);
    expect(sql).toContain('  PRIMARY KEY (id)\n);');
    expect(sql).toContain(
      'ALTER TABLE opcion_menu ADD CONSTRAINT fk_opcion_menu_dia_servicio_id FOREIGN KEY (dia_servicio_id) REFERENCES dia_servicio (id) ON DELETE CASCADE;',
    );
    expect(sql).toContain('REFERENCES colaborador (id) ON DELETE RESTRICT;');
    expect(sql).toMatch(/CREATE UNIQUE INDEX idx_pedido_por_colaborador_y_fecha ON pedido \(colaborador_id, fecha\);/);
  });

  it('crea una tabla por entidad y una FK por relación en todo el golden set', () => {
    for (const modelo of todosLosModelos()) {
      const sql = generateDdl(modelo);
      const puentes = modelo.relationships.filter((r) => r.cardinality === 'N:M' && r.joinTableName).length;
      expect(sql.match(/^CREATE TABLE /gm)).toHaveLength(modelo.entities.length + puentes);
      const directas = modelo.relationships.filter((r) => !(r.cardinality === 'N:M' && r.joinTableName) && r.foreignKeyAttributeId);
      expect(sql.match(/ADD CONSTRAINT fk_/g) ?? []).toHaveLength(directas.length);
      expect(sql.match(/CREATE (UNIQUE )?INDEX /g) ?? []).toHaveLength(modelo.indexes.length);
    }
  });

  it('arma la tabla puente de una relación N:M y escapa comillas en literales', () => {
    const modelo = DataModel.parse({
      confidence: 0.9,
      entities: [
        {
          id: 'curso',
          name: 'Curso',
          tableName: 'curso',
          description: 'Un curso',
          primaryKey: ['id'],
          attributes: [
            { id: 'id', name: 'id', type: 'uuid', nullable: false, description: 'Id' },
            { id: 'titulo', name: 'titulo', type: 'text', nullable: false, defaultValue: "O'Higgins", description: 'Título' },
          ],
        },
        {
          id: 'alumno',
          name: 'Alumno',
          tableName: 'alumno',
          description: 'Un alumno',
          primaryKey: ['id'],
          attributes: [{ id: 'id', name: 'id', type: 'uuid', nullable: false, description: 'Id' }],
        },
      ],
      relationships: [
        {
          id: 'inscripcion',
          fromEntityId: 'alumno',
          toEntityId: 'curso',
          cardinality: 'N:M',
          joinTableName: 'inscripcion',
          onDelete: 'cascade',
          description: 'Alumnos inscritos en cursos',
        },
      ],
    });
    const sql = generateDdl(modelo);
    expect(sql).toContain("titulo text NOT NULL DEFAULT 'O''Higgins'");
    expect(sql).toContain('CREATE TABLE inscripcion (\n  alumno_id uuid NOT NULL,\n  curso_id uuid NOT NULL,\n  PRIMARY KEY (alumno_id, curso_id)\n);');
    expect(sql).toContain('ALTER TABLE inscripcion ADD FOREIGN KEY (alumno_id) REFERENCES alumno (id) ON DELETE CASCADE;');
    expect(sql).toContain('ALTER TABLE inscripcion ADD FOREIGN KEY (curso_id) REFERENCES curso (id) ON DELETE CASCADE;');
  });
});
