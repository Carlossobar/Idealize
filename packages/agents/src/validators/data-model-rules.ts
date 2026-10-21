import { AttributeType, type DataModel, type Entity, type StateRef } from '@idealize/schemas';

/**
 * Invariantes del modelo físico de datos (ID-115).
 *
 * Viven acá, y no en el postcheck de A2, por dos razones:
 *
 * - V1 las corre sobre el estado aprobado en **cada** validación posterior.
 *   Un modelo editado a mano en el gate no pasa por el postcheck del
 *   especialista, y sin esto un `varchar` sin largo llegaría intacto al
 *   documento final.
 * - A2 las reutiliza como postcheck, así que hay una sola definición de qué es
 *   un modelo válido. Dos copias divergen en silencio.
 *
 * El esquema Zod ya garantiza la forma de cada pieza. Esto revisa lo que la
 * forma no puede expresar: que las piezas encajen entre sí y que los tipos
 * tengan sentido para un DDL.
 */
export interface DataModelFinding {
  message: string;
  refs: StateRef[];
  suggestedFix: string | null;
}

export interface DataModelRule {
  code: string;
  severity: 'error' | 'warning';
  description: string;
  check(model: DataModel): DataModelFinding[];
}

const entidad = (id: string): StateRef => ({ kind: 'entity', id });
const atributo = (id: string): StateRef => ({ kind: 'attribute', id });

/** Tipos que no aceptan parámetros: un `typeParams` ahí es un error del modelo. */
const SIN_PARAMETROS: ReadonlySet<string> = new Set([
  'uuid',
  'text',
  'integer',
  'bigint',
  'boolean',
  'date',
  'timestamptz',
  'json',
  'enum',
]);

/** Tipos válidos como elemento de un `array`. Un array de arrays o de enums no tiene DDL directo. */
const ELEMENTOS_DE_ARRAY: ReadonlySet<string> = new Set(
  AttributeType.options.filter((tipo) => tipo !== 'array' && tipo !== 'enum'),
);

/** Problema con los parámetros del tipo, o `null` si están bien. */
function problemaDeParametros(tipo: string, params: string | null): string | null {
  if (SIN_PARAMETROS.has(tipo)) {
    return params === null ? null : `el tipo "${tipo}" no lleva parámetros y declara "${params}"`;
  }

  if (tipo === 'varchar') {
    if (params === null) return 'es varchar sin largo máximo';
    const largo = Number(params);
    return Number.isInteger(largo) && largo > 0 && largo <= 10_485_760
      ? null
      : `es varchar con un largo inválido ("${params}")`;
  }

  if (tipo === 'decimal') {
    if (params === null) return 'es decimal sin precisión ni escala';
    const partes = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(params);
    if (partes === null)
      return `es decimal con parámetros "${params}", y se esperan "precisión,escala"`;
    const [precision, escala] = [Number(partes[1]), Number(partes[2])];
    return precision >= 1 && precision <= 1000 && escala <= precision
      ? null
      : `es decimal(${params}): la precisión va de 1 a 1000 y la escala no puede superarla`;
  }

  if (tipo === 'array') {
    if (params === null) return 'es array sin tipo de elemento';
    return ELEMENTOS_DE_ARRAY.has(params.trim())
      ? null
      : `es array de "${params}", que no es un tipo de elemento admitido`;
  }

  return null;
}

/** Atributo único de la PK, o `null` si la PK es compuesta o cita algo que no existe. */
function pkSimple(entity: Entity) {
  if (entity.primaryKey.length !== 1) return null;
  return entity.attributes.find((a) => a.id === entity.primaryKey[0]) ?? null;
}

function repetidos(valores: readonly string[]): Map<string, number> {
  const conteo = new Map<string, number>();
  for (const valor of valores) conteo.set(valor, (conteo.get(valor) ?? 0) + 1);
  return new Map([...conteo].filter(([, veces]) => veces > 1));
}

export const DATA_MODEL_RULES: readonly DataModelRule[] = [
  {
    code: 'RELACION_SIN_ENTIDAD',
    severity: 'error',
    description: 'Toda relación conecta entidades declaradas, con una FK que existe.',
    check(model) {
      const entidades = new Set(model.entities.map((e) => e.id));
      const atributosPorEntidad = new Map(
        model.entities.map((e) => [e.id, new Set(e.attributes.map((a) => a.id))]),
      );

      return model.relationships.flatMap((relacion) => {
        const colgantes = [relacion.fromEntityId, relacion.toEntityId].filter(
          (id) => !entidades.has(id),
        );
        if (colgantes.length > 0) {
          return [
            {
              message: `La relación "${relacion.id}" conecta entidades inexistentes: ${colgantes.join(', ')}.`,
              refs: colgantes.map(entidad),
              suggestedFix: 'Corrige el id, o declara la entidad que falta.',
            },
          ];
        }

        const fk = relacion.foreignKeyAttributeId;
        if (fk === null || atributosPorEntidad.get(relacion.fromEntityId)?.has(fk)) return [];
        return [
          {
            message: `La relación "${relacion.id}" usa la clave foránea "${fk}", que la entidad "${relacion.fromEntityId}" no declara como atributo.`,
            refs: [entidad(relacion.fromEntityId), atributo(fk)],
            suggestedFix: 'Agrega el atributo a la entidad origen, o apunta a uno existente.',
          },
        ];
      });
    },
  },
  {
    code: 'RELACION_SIN_CLAVE',
    severity: 'error',
    description:
      'Una relación N:M declara su tabla puente; las demás declaran su FK, del lado que la tiene.',
    check(model) {
      return model.relationships.flatMap((relacion): DataModelFinding[] => {
        if (relacion.cardinality === 'N:M') {
          return relacion.joinTableName === null
            ? [
                {
                  message: `La relación N:M "${relacion.id}" no declara tabla puente.`,
                  refs: [entidad(relacion.fromEntityId), entidad(relacion.toEntityId)],
                  suggestedFix:
                    'Declara joinTableName, o modela la tabla puente como entidad si lleva atributos propios.',
                },
              ]
            : [];
        }

        if (relacion.foreignKeyAttributeId === null) {
          return [
            {
              message: `La relación "${relacion.id}" es ${relacion.cardinality} y no declara clave foránea.`,
              refs: [entidad(relacion.fromEntityId)],
              suggestedFix: 'Declara el atributo FK en la entidad que lo contiene.',
            },
          ];
        }

        // La FK está siempre en el origen. En 1:N eso pone la columna en el
        // lado "uno", que es al revés: la IA que implemente no sabría cuál de
        // las dos lecturas creer.
        if (relacion.cardinality === '1:N') {
          return [
            {
              message: `La relación "${relacion.id}" es 1:N con la clave foránea en el origen "${relacion.fromEntityId}", que es el lado "uno".`,
              refs: [entidad(relacion.fromEntityId), entidad(relacion.toEntityId)],
              suggestedFix: `Exprésala como N:1 desde la entidad que tiene la columna FK.`,
            },
          ];
        }
        return [];
      });
    },
  },
  {
    code: 'FK_INCOHERENTE',
    severity: 'error',
    description:
      'La FK de una relación 1:1 es única, y la de una relación con borrado set-null es nulable.',
    check(model) {
      const porId = new Map(model.entities.map((e) => [e.id, e]));

      return model.relationships.flatMap((relacion): DataModelFinding[] => {
        const fk = porId
          .get(relacion.fromEntityId)
          ?.attributes.find((a) => a.id === relacion.foreignKeyAttributeId);
        if (fk === undefined) return [];

        const hallazgos: DataModelFinding[] = [];
        const refs = [entidad(relacion.fromEntityId), atributo(fk.id)];

        // Sin unicidad, nada impide que dos filas apunten al mismo destino: la
        // relación es N:1 aunque el diagrama diga otra cosa.
        if (relacion.cardinality === '1:1' && !fk.unique) {
          hallazgos.push({
            message: `La relación 1:1 "${relacion.id}" usa la clave foránea "${fk.id}", que no es única.`,
            refs,
            suggestedFix: 'Marca la FK como unique, o declara la relación como N:1.',
          });
        }

        // Postgres intentaría escribir NULL en una columna NOT NULL al borrar
        // el padre, y el borrado fallaría en producción, no en el diseño.
        if (relacion.onDelete === 'set-null' && !fk.nullable) {
          hallazgos.push({
            message: `La relación "${relacion.id}" borra con set-null, pero la clave foránea "${fk.id}" no es nulable.`,
            refs,
            suggestedFix: 'Haz la FK nulable, o elige restrict o cascade.',
          });
        }
        return hallazgos;
      });
    },
  },
  {
    code: 'PK_INVALIDA',
    severity: 'error',
    description: 'La clave primaria cita atributos declarados y ninguno es nulable.',
    check(model) {
      return model.entities.flatMap((entity) =>
        entity.primaryKey.flatMap((pk): DataModelFinding[] => {
          const attribute = entity.attributes.find((a) => a.id === pk);
          if (attribute === undefined) {
            return [
              {
                message: `La clave primaria de "${entity.id}" cita el atributo "${pk}", que la entidad no declara.`,
                refs: [entidad(entity.id), atributo(pk)],
                suggestedFix: 'Apunta la PK a un atributo existente, normalmente un uuid "id".',
              },
            ];
          }
          if (attribute.nullable) {
            return [
              {
                message: `La clave primaria de "${entity.id}" incluye "${pk}", que es nulable: una clave primaria no puede faltar.`,
                refs: [entidad(entity.id), atributo(pk)],
                suggestedFix: 'Marca el atributo como no nulable.',
              },
            ];
          }
          return [];
        }),
      );
    },
  },
  {
    code: 'TIPO_INVALIDO',
    severity: 'error',
    description:
      'Cada tipo lleva exactamente los parámetros que su DDL necesita, y solo enum declara valores.',
    check(model) {
      return model.entities.flatMap((entity) =>
        entity.attributes.flatMap((attribute): DataModelFinding[] => {
          const ruta = `${entity.id}.${attribute.id}`;
          const refs = [entidad(entity.id), atributo(attribute.id)];
          const hallazgos: DataModelFinding[] = [];

          if (attribute.type === 'enum' && attribute.enumValues.length === 0) {
            hallazgos.push({
              message: `El atributo "${ruta}" es enum pero no declara valores permitidos.`,
              refs,
              suggestedFix: 'Lista los valores en enumValues.',
            });
          }
          if (attribute.type !== 'enum' && attribute.enumValues.length > 0) {
            hallazgos.push({
              message: `El atributo "${ruta}" declara valores de enum pero su tipo es "${attribute.type}".`,
              refs,
              suggestedFix: 'Cambia el tipo a enum, o quita los valores.',
            });
          }

          const problema = problemaDeParametros(attribute.type, attribute.typeParams);
          if (problema !== null) {
            hallazgos.push({
              message: `El atributo "${ruta}" ${problema}.`,
              refs,
              suggestedFix:
                'varchar lleva el largo ("120"), decimal "precisión,escala" ("10,2"), array el tipo del elemento ("text"); el resto, null.',
            });
          }
          return hallazgos;
        }),
      );
    },
  },
  {
    code: 'FK_TIPO_INCOMPATIBLE',
    severity: 'error',
    description: 'Una clave foránea tiene el mismo tipo que la clave primaria a la que apunta.',
    check(model) {
      const porId = new Map(model.entities.map((e) => [e.id, e]));

      return model.relationships.flatMap((relacion): DataModelFinding[] => {
        const fkId = relacion.foreignKeyAttributeId;
        if (fkId === null) return [];

        const origen = porId.get(relacion.fromEntityId);
        const destino = porId.get(relacion.toEntityId);
        const fk = origen?.attributes.find((a) => a.id === fkId);
        // Entidades o FK colgantes ya las reporta RELACION_SIN_ENTIDAD, y una
        // PK compuesta no se puede apuntar con una sola columna de todos modos.
        const pk = destino ? pkSimple(destino) : null;
        if (fk === undefined || pk === null) return [];

        if (fk.type === pk.type && (fk.typeParams ?? null) === (pk.typeParams ?? null)) return [];

        const describir = (a: typeof fk) => (a.typeParams ? `${a.type}(${a.typeParams})` : a.type);
        return [
          {
            message: `La clave foránea "${relacion.fromEntityId}.${fk.id}" es ${describir(fk)}, pero la clave primaria de "${relacion.toEntityId}" es ${describir(pk)}.`,
            refs: [entidad(relacion.fromEntityId), atributo(fk.id), entidad(relacion.toEntityId)],
            suggestedFix: 'Usa en la FK exactamente el tipo de la PK que referencia.',
          },
        ];
      });
    },
  },
  {
    code: 'INDICE_INVALIDO',
    severity: 'error',
    description: 'Todo índice cita una entidad declarada y atributos que esa entidad tiene.',
    check(model) {
      const atributosPorEntidad = new Map(
        model.entities.map((e) => [e.id, new Set(e.attributes.map((a) => a.id))]),
      );

      return model.indexes.flatMap((index): DataModelFinding[] => {
        const atributos = atributosPorEntidad.get(index.entityId);
        if (atributos === undefined) {
          return [
            {
              message: `El índice "${index.id}" cita la entidad "${index.entityId}", que no existe.`,
              refs: [entidad(index.entityId)],
              suggestedFix: 'Corrige el id de la entidad, o elimina el índice.',
            },
          ];
        }
        return index.attributeIds
          .filter((id) => !atributos.has(id))
          .map((id) => ({
            message: `El índice "${index.id}" cita el atributo "${index.entityId}.${id}", que no existe.`,
            refs: [entidad(index.entityId), atributo(id)],
            suggestedFix: 'Corrige el id del atributo, o elimina el índice.',
          }));
      });
    },
  },
  {
    code: 'NOMBRE_DUPLICADO',
    severity: 'error',
    description:
      'Ids de entidad, nombres de tabla (incluidas las tablas puente) y columnas de una misma tabla no se repiten.',
    check(model) {
      const hallazgos: DataModelFinding[] = [];

      for (const [id, veces] of repetidos(model.entities.map((e) => e.id))) {
        hallazgos.push({
          message: `El id de entidad "${id}" está repetido en ${veces} entidades.`,
          refs: [entidad(id)],
          suggestedFix: 'Fusiona las entidades o dale a cada una un id propio.',
        });
      }

      const tablas = [
        ...model.entities.map((e) => e.tableName),
        ...model.relationships.flatMap((r) => (r.joinTableName ? [r.joinTableName] : [])),
      ];
      for (const [tabla, veces] of repetidos(tablas)) {
        hallazgos.push({
          message: `El nombre de tabla "${tabla}" está repetido en ${veces} entidades o tablas puente.`,
          refs: model.entities.filter((e) => e.tableName === tabla).map((e) => entidad(e.id)),
          suggestedFix: 'Cada tabla necesita un nombre único en el esquema.',
        });
      }

      for (const entity of model.entities) {
        for (const [columna, veces] of repetidos(entity.attributes.map((a) => a.name))) {
          hallazgos.push({
            message: `La columna "${columna}" está repetida ${veces} veces en "${entity.id}".`,
            refs: [entidad(entity.id)],
            suggestedFix: 'Renombra o fusiona los atributos repetidos.',
          });
        }
        for (const [id, veces] of repetidos(entity.attributes.map((a) => a.id))) {
          hallazgos.push({
            message: `El id de atributo "${id}" está repetido ${veces} veces en "${entity.id}".`,
            refs: [entidad(entity.id), atributo(id)],
            suggestedFix: 'Cada atributo necesita un id propio dentro de su entidad.',
          });
        }
      }

      return hallazgos;
    },
  },
];

/**
 * Problemas del modelo en prosa, para el postcheck de A2 y para quien valide un
 * modelo editado a mano (el editor de la web, la API de artefactos).
 */
export function checkDataModel(model: DataModel): string[] {
  return DATA_MODEL_RULES.filter((rule) => rule.severity === 'error').flatMap((rule) =>
    rule.check(model).map((finding) => finding.message),
  );
}
