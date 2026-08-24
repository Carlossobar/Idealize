import { A2Input, A2_DataModel, type DataModel } from '@idealize/schemas';
import { A2_PREFIX } from '../prompts/a2-datamodel.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import { block, requireSection, type Specialist } from '../specialist.js';

export const a2DataModel: Specialist<typeof A2Input, typeof A2_DataModel.output> = {
  contract: A2_DataModel,
  stages: A2_DataModel.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A2_PREFIX}`,

  buildInput(state, feedback) {
    return A2Input.parse({
      discovery: requireSection(state, 'discovery', 'A2_DATAMODEL'),
      feedback,
    });
  },

  renderUserContent(input) {
    return [
      '# Definición aprobada del producto',
      '',
      'Este contenido fue revisado y aprobado por una persona. Es vinculante.',
      '',
      block('Problema y alcance', {
        problem: input.discovery.problem,
        mvpScope: input.discovery.mvpScope,
      }),
      block('Usuarios objetivo', input.discovery.targetUsers),
      block('Requisitos, reglas de negocio y casos borde', {
        requirements: input.discovery.requirements,
        businessRules: input.discovery.businessRules,
        edgeCases: input.discovery.edgeCases,
      }),
      renderFeedback(input.feedback),
      'Produce el objeto JSON con el modelo físico de base de datos: entidades, atributos tipados, claves primarias, relaciones con su cardinalidad y política de borrado, e índices justificados.',
    ].join('\n');
  },

  postcheck(output: DataModel) {
    const problemas: string[] = [];
    const entityIds = new Set(output.entities.map((e) => e.id));
    const attributesByEntity = new Map(
      output.entities.map((e) => [e.id, new Set(e.attributes.map((a) => a.id))]),
    );

    const tableNames = new Map<string, number>();
    for (const entity of output.entities) {
      tableNames.set(entity.tableName, (tableNames.get(entity.tableName) ?? 0) + 1);

      const atributos = attributesByEntity.get(entity.id)!;
      for (const pk of entity.primaryKey) {
        if (!atributos.has(pk)) {
          problemas.push(
            `La clave primaria de "${entity.id}" cita el atributo "${pk}", que la entidad no declara.`,
          );
        }
      }

      for (const attribute of entity.attributes) {
        if (attribute.type === 'enum' && attribute.enumValues.length === 0) {
          problemas.push(
            `El atributo "${entity.id}.${attribute.id}" es enum pero no declara valores permitidos.`,
          );
        }
        if (attribute.type !== 'enum' && attribute.enumValues.length > 0) {
          problemas.push(
            `El atributo "${entity.id}.${attribute.id}" declara valores de enum pero su tipo es "${attribute.type}".`,
          );
        }
      }
    }

    for (const [tableName, count] of tableNames) {
      if (count > 1)
        problemas.push(`El nombre de tabla "${tableName}" está repetido en ${count} entidades.`);
    }

    for (const relationship of output.relationships) {
      for (const [extremo, id] of [
        ['origen', relationship.fromEntityId],
        ['destino', relationship.toEntityId],
      ] as const) {
        if (!entityIds.has(id)) {
          problemas.push(
            `La relación "${relationship.id}" cita como ${extremo} la entidad "${id}", que no existe.`,
          );
        }
      }

      if (relationship.cardinality === 'N:M') {
        if (relationship.joinTableName === null) {
          problemas.push(`La relación N:M "${relationship.id}" no declara tabla puente.`);
        }
      } else if (relationship.foreignKeyAttributeId !== null) {
        const atributos = attributesByEntity.get(relationship.fromEntityId);
        if (atributos && !atributos.has(relationship.foreignKeyAttributeId)) {
          problemas.push(
            `La relación "${relationship.id}" usa como clave foránea "${relationship.foreignKeyAttributeId}", que la entidad origen no declara.`,
          );
        }
      }
    }

    for (const index of output.indexes) {
      const atributos = attributesByEntity.get(index.entityId);
      if (!atributos) {
        problemas.push(
          `El índice "${index.id}" cita la entidad "${index.entityId}", que no existe.`,
        );
        continue;
      }
      for (const attributeId of index.attributeIds) {
        if (!atributos.has(attributeId)) {
          problemas.push(
            `El índice "${index.id}" cita el atributo "${index.entityId}.${attributeId}", que no existe.`,
          );
        }
      }
    }

    return problemas;
  },
};
