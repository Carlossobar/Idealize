import type { Attribute, DataModel, Entity, Relationship } from '@idealize/schemas';

/**
 * DDL de Postgres a partir del modelo de datos, para la pestaña SQL del
 * diagrama.
 *
 * Es una vista del modelo, igual que el Mermaid: las tablas primero y las
 * claves foráneas al final con `ALTER TABLE`, así el orden de creación no
 * importa y las referencias a la misma tabla (creado_por → colaborador) no
 * necesitan un caso especial. Los enum pasan a `CREATE TYPE` con nombre
 * `<tabla>_<columna>`, que es único por construcción.
 */
const ON_DELETE: Record<Relationship['onDelete'], string> = {
  cascade: 'CASCADE',
  restrict: 'RESTRICT',
  'set-null': 'SET NULL',
  'no-action': 'NO ACTION',
};

/** Tipos cuyo default se escribe tal cual: números, booleanos y expresiones. */
const DEFAULT_CRUDO = new Set<Attribute['type']>(['integer', 'bigint', 'decimal', 'boolean']);

const enumType = (entity: Entity, attribute: Attribute) => `${entity.tableName}_${attribute.name}`;

const literal = (texto: string) => `'${texto.replace(/'/g, "''")}'`;

export function sqlType(entity: Entity, attribute: Attribute): string {
  const params = attribute.typeParams;
  switch (attribute.type) {
    case 'varchar':
      return params ? `varchar(${params})` : 'varchar';
    case 'decimal':
      return params ? `numeric(${params})` : 'numeric';
    case 'json':
      return 'jsonb';
    case 'enum':
      return attribute.enumValues.length > 0 ? enumType(entity, attribute) : 'text';
    case 'array':
      return `${params ?? 'text'}[]`;
    default:
      return attribute.type;
  }
}

function defaultDe(attribute: Attribute): string | null {
  const valor = attribute.defaultValue;
  if (valor === null) return null;
  // Una llamada (now(), gen_random_uuid()) o un literal ya entre comillas va tal cual.
  if (DEFAULT_CRUDO.has(attribute.type) || /\)$/.test(valor) || /^'.*'$/.test(valor)) return valor;
  return literal(valor);
}

const columnasPk = (entity: Entity) =>
  entity.primaryKey
    .map((id) => entity.attributes.find((a) => a.id === id))
    .filter((a): a is Attribute => a !== undefined);

export function generateDdl(model: DataModel): string {
  const entidades = new Map(model.entities.map((e) => [e.id, e]));
  const bloques: string[] = [];

  const tipos = model.entities.flatMap((e) =>
    e.attributes
      .filter((a) => a.type === 'enum' && a.enumValues.length > 0)
      .map((a) => `CREATE TYPE ${enumType(e, a)} AS ENUM (${a.enumValues.map(literal).join(', ')});`),
  );
  if (tipos.length > 0) bloques.push(tipos.join('\n'));

  for (const entity of model.entities) {
    const lineas = entity.attributes.map((a) => {
      const partes = [`  ${a.name}`, sqlType(entity, a)];
      if (!a.nullable) partes.push('NOT NULL');
      if (a.unique) partes.push('UNIQUE');
      const porDefecto = defaultDe(a);
      if (porDefecto !== null) partes.push(`DEFAULT ${porDefecto}`);
      return partes.join(' ');
    });
    const pk = columnasPk(entity);
    if (pk.length > 0) lineas.push(`  PRIMARY KEY (${pk.map((a) => a.name).join(', ')})`);
    bloques.push(`-- ${entity.name}: ${entity.description}\nCREATE TABLE ${entity.tableName} (\n${lineas.join(',\n')}\n);`);
  }

  const foraneas: string[] = [];
  for (const r of model.relationships) {
    const desde = entidades.get(r.fromEntityId);
    const hacia = entidades.get(r.toEntityId);
    if (!desde || !hacia) continue;
    const pkHacia = columnasPk(hacia);
    if (pkHacia.length === 0) continue;

    if (r.cardinality === 'N:M' && r.joinTableName) {
      // La tabla puente lleva una FK a cada lado y su PK es el par.
      const pkDesde = columnasPk(desde);
      const col = (e: Entity, a: Attribute) => ({ nombre: `${e.tableName}_${a.name}`, tipo: sqlType(e, a), e, a });
      const lado = [...pkDesde.map((a) => col(desde, a)), ...pkHacia.map((a) => col(hacia, a))];
      const lineas = lado.map((c) => `  ${c.nombre} ${c.tipo} NOT NULL`);
      lineas.push(`  PRIMARY KEY (${lado.map((c) => c.nombre).join(', ')})`);
      bloques.push(`-- ${r.description}\nCREATE TABLE ${r.joinTableName} (\n${lineas.join(',\n')}\n);`);
      for (const [e, pk] of [
        [desde, pkDesde],
        [hacia, pkHacia],
      ] as const) {
        const cols = pk.map((a) => `${e.tableName}_${a.name}`).join(', ');
        foraneas.push(
          `ALTER TABLE ${r.joinTableName} ADD FOREIGN KEY (${cols}) REFERENCES ${e.tableName} (${pk.map((a) => a.name).join(', ')}) ON DELETE ${ON_DELETE[r.onDelete]};`,
        );
      }
      continue;
    }

    const fk = desde.attributes.find((a) => a.id === r.foreignKeyAttributeId);
    if (!fk) continue;
    foraneas.push(
      `ALTER TABLE ${desde.tableName} ADD CONSTRAINT fk_${desde.tableName}_${fk.name} FOREIGN KEY (${fk.name}) REFERENCES ${hacia.tableName} (${pkHacia[0]!.name}) ON DELETE ${ON_DELETE[r.onDelete]};`,
    );
  }
  if (foraneas.length > 0) bloques.push(foraneas.join('\n'));

  const indices = model.indexes.flatMap((i) => {
    const entity = entidades.get(i.entityId);
    if (!entity) return [];
    const cols = i.attributeIds
      .map((id) => entity.attributes.find((a) => a.id === id)?.name)
      .filter((n): n is string => n !== undefined);
    if (cols.length === 0) return [];
    const nombre = `idx_${i.id.replace(/[^a-zA-Z0-9]+/g, '_')}`.slice(0, 63);
    return [`-- ${i.rationale}\nCREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${nombre} ON ${entity.tableName} (${cols.join(', ')});`];
  });
  if (indices.length > 0) bloques.push(indices.join('\n'));

  return `${bloques.join('\n\n')}\n`;
}
