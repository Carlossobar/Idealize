import { describe, expect, it } from 'vitest';
import { DataModel, dataModelToMermaid } from '../src/index.js';
import { validDataModel } from './fixtures.js';

/** El fixture con lo que el diagrama tiene que saber dibujar: decimal, enum, N:M y FK nulable. */
function modelo(): DataModel {
  const m = DataModel.parse(structuredClone(validDataModel));
  const turno = m.entities.find((e) => e.id === 'turno')!;
  turno.attributes.push(
    {
      id: 'tarifa',
      name: 'tarifa',
      type: 'decimal',
      typeParams: '10,2',
      nullable: false,
      unique: false,
      defaultValue: null,
      enumValues: [],
      description: 'Monto pagado por el turno',
    },
    {
      id: 'estado',
      name: 'estado',
      type: 'enum',
      typeParams: null,
      nullable: false,
      unique: false,
      defaultValue: null,
      enumValues: ['borrador', 'publicado'],
      description: 'Ciclo de vida del turno',
    },
  );
  const agente = m.entities.find((e) => e.id === 'agente')!;
  agente.attributes.push({
    id: 'correo',
    name: 'correo',
    type: 'varchar',
    typeParams: '254',
    nullable: true,
    unique: true,
    defaultValue: null,
    enumValues: [],
    description: 'Correo "institucional" del agente',
  });
  m.relationships.push({
    id: 'agente-cubre-turnos',
    fromEntityId: 'agente',
    toEntityId: 'turno',
    cardinality: 'N:M',
    foreignKeyAttributeId: null,
    joinTableName: 'agente_turno',
    onDelete: 'cascade',
    description: 'Relación de prueba',
  });
  return m;
}

describe('dataModelToMermaid', () => {
  it('empieza con erDiagram y dibuja una caja por tabla', () => {
    const salida = dataModelToMermaid(modelo());
    expect(salida.split('\n')[0]).toBe('erDiagram');
    expect(salida).toContain('    agente {');
    expect(salida).toContain('    turno {');
  });

  it('marca PK, FK y UK', () => {
    const salida = dataModelToMermaid(modelo());
    expect(salida).toContain('        uuid id PK');
    expect(salida).toContain('        uuid agente_id FK');
    expect(salida).toContain('        varchar(254) correo UK "nulable"');
  });

  it('lleva al comentario lo que el token de tipo de Mermaid no admite', () => {
    const salida = dataModelToMermaid(modelo());
    // `decimal(10,2)` tiene una coma, que Mermaid no acepta en el tipo.
    expect(salida).toContain('        decimal tarifa "decimal(10,2)"');
    expect(salida).toContain('        enum estado "borrador | publicado"');
  });

  it('usa la cardinalidad y la obligatoriedad de la FK en el conector', () => {
    const m = modelo();
    expect(dataModelToMermaid(m)).toContain('    turno }o--|| agente : "turno-pertenece-a-agente"');

    m.entities
      .find((e) => e.id === 'turno')!
      .attributes.find((a) => a.id === 'agente-id')!.nullable = true;
    expect(dataModelToMermaid(m)).toContain('    turno }o--o| agente : "turno-pertenece-a-agente"');
  });

  it('nombra la tabla puente en las relaciones N:M', () => {
    expect(dataModelToMermaid(modelo())).toContain(
      '    agente }o--o{ turno : "agente-cubre-turnos (agente_turno)"',
    );
  });

  it('no deja comillas dobles dentro de un comentario', () => {
    const m = modelo();
    m.entities[0]!.attributes[0]!.type = 'enum';
    m.entities[0]!.attributes[0]!.enumValues = ['valor "raro"'];
    const linea = dataModelToMermaid(m)
      .split('\n')
      .find((l) => l.includes(' id PK'))!;
    expect(linea.match(/"/g)).toHaveLength(2);
  });

  it('no dibuja una relación colgante en vez de inventar la entidad', () => {
    const m = modelo();
    m.relationships[0]!.toEntityId = 'sucursal';
    expect(dataModelToMermaid(m)).not.toContain('sucursal');
  });
});
