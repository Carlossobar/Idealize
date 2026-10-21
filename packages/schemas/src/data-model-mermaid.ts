import type { Attribute, DataModel, Entity, Relationship } from './data-model.js';

/**
 * Traduce el modelo de datos a un `erDiagram` de Mermaid (ID-120).
 *
 * Vive en `@idealize/schemas` y no en los agentes porque lo consumen dos lados
 * que no deben depender de ellos: la vista previa del editor del modelo en la
 * web (ID-126) y los documentos finales de A6.
 *
 * El diagrama es una vista, no la fuente de verdad: lo que Mermaid no puede
 * dibujar (la precisión de un decimal, los valores de un enum) va como
 * comentario del atributo, y si eso tampoco alcanza, el DDL manda.
 */

/** Tipos cuyo parámetro cabe en el token de tipo que Mermaid acepta. */
const TOKEN_SEGURO = /^[A-Za-z0-9_]+$/;

function tipoDe(attribute: Attribute): { token: string; detalle: string | null } {
  const params = attribute.typeParams;
  if (params === null) return { token: attribute.type, detalle: null };
  // Mermaid admite paréntesis en el tipo, pero no comas ni espacios:
  // `varchar(120)` va tal cual y `decimal(10,2)` pasa al comentario.
  if (TOKEN_SEGURO.test(params)) return { token: `${attribute.type}(${params})`, detalle: null };
  return { token: attribute.type, detalle: `${attribute.type}(${params})` };
}

/** Comentario del atributo, o `null` si no hay nada que el tipo no diga ya. */
function comentario(attribute: Attribute, detalleTipo: string | null): string | null {
  const partes: string[] = [];
  if (detalleTipo !== null) partes.push(detalleTipo);
  if (attribute.type === 'enum' && attribute.enumValues.length > 0) {
    partes.push(attribute.enumValues.join(' | '));
  }
  if (attribute.nullable) partes.push('nulable');
  if (partes.length === 0) return null;
  // Las comillas dobles cierran el comentario en Mermaid: no pueden ir adentro.
  return partes.join('; ').replace(/"/g, "'");
}

function claves(entity: Entity, attribute: Attribute, foraneas: ReadonlySet<string>): string[] {
  const marcas: string[] = [];
  if (entity.primaryKey.includes(attribute.id)) marcas.push('PK');
  if (foraneas.has(`${entity.id}/${attribute.id}`)) marcas.push('FK');
  if (attribute.unique && !entity.primaryKey.includes(attribute.id)) marcas.push('UK');
  return marcas;
}

/**
 * Notación de pata de gallo entre origen y destino.
 *
 * La FK vive en el origen, así que el lado destino es "exactamente uno" si la
 * FK es obligatoria y "cero o uno" si es nulable: un turno sin agente asignado
 * es un caso real, y el diagrama tiene que decirlo.
 */
function conector(relacion: Relationship, fkNulable: boolean): string {
  const destinoUno = fkNulable ? 'o|' : '||';
  switch (relacion.cardinality) {
    case 'N:1':
      return `}o--${destinoUno}`;
    case '1:1':
      return `|o--${destinoUno}`;
    case '1:N':
      return '||--o{';
    case 'N:M':
      return '}o--o{';
  }
}

export function dataModelToMermaid(model: DataModel): string {
  const porId = new Map(model.entities.map((entity) => [entity.id, entity]));
  const foraneas = new Set(
    model.relationships.flatMap((r) =>
      r.foreignKeyAttributeId ? [`${r.fromEntityId}/${r.foreignKeyAttributeId}`] : [],
    ),
  );

  const lineas: string[] = ['erDiagram'];

  for (const entity of model.entities) {
    lineas.push(`    ${entity.tableName} {`);
    for (const attribute of entity.attributes) {
      const { token, detalle } = tipoDe(attribute);
      const marcas = claves(entity, attribute, foraneas);
      const nota = comentario(attribute, detalle);
      lineas.push(
        [
          `        ${token} ${attribute.name}`,
          marcas.length > 0 ? ` ${marcas.join(', ')}` : '',
          nota !== null ? ` "${nota}"` : '',
        ].join(''),
      );
    }
    lineas.push('    }');
  }

  for (const relacion of model.relationships) {
    const origen = porId.get(relacion.fromEntityId);
    const destino = porId.get(relacion.toEntityId);
    // Una relación colgante no se dibuja: Mermaid inventaría una entidad vacía
    // con ese nombre, y el diagrama mentiría. V1 ya la reporta.
    if (origen === undefined || destino === undefined) continue;

    const fk = origen.attributes.find((a) => a.id === relacion.foreignKeyAttributeId);
    const etiqueta =
      relacion.cardinality === 'N:M' && relacion.joinTableName
        ? `${relacion.id} (${relacion.joinTableName})`
        : relacion.id;
    lineas.push(
      `    ${origen.tableName} ${conector(relacion, fk?.nullable ?? false)} ${destino.tableName} : "${etiqueta}"`,
    );
  }

  return lineas.join('\n');
}
