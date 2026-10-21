import { z } from 'zod';
import { Confidence, NonEmptyText, Slug, SqlIdentifier } from './common.js';

/**
 * Tipos físicos soportados. Es una lista cerrada a propósito: si A2 pudiera
 * inventar tipos, la IA externa que implemente el producto tendría que decidir
 * el mapeo, que es justo lo que Idealize debe evitar.
 */
export const AttributeType = z.enum([
  'uuid',
  'text',
  'varchar',
  'integer',
  'bigint',
  'decimal',
  'boolean',
  'date',
  'timestamptz',
  'json',
  'enum',
  'array',
]);

export const Attribute = z.object({
  id: Slug,
  name: SqlIdentifier.describe('Nombre de la columna en el DDL'),
  type: AttributeType,
  /** Longitud de `varchar`, precisión de `decimal`. Null para tipos sin parámetro. */
  typeParams: z.string().nullable().default(null),
  nullable: z.boolean(),
  unique: z.boolean().default(false),
  defaultValue: z.string().nullable().default(null),
  /** Valores permitidos cuando `type` es `enum`. */
  enumValues: z.array(NonEmptyText).default([]),
  description: NonEmptyText,
});

export const Entity = z.object({
  id: Slug,
  name: NonEmptyText,
  tableName: SqlIdentifier,
  description: NonEmptyText,
  attributes: z.array(Attribute).min(1),
  primaryKey: z.array(Slug).min(1).describe('Ids de atributos que forman la PK'),
});

export const Cardinality = z.enum(['1:1', '1:N', 'N:1', 'N:M']);

export const Relationship = z.object({
  id: Slug,
  fromEntityId: Slug,
  toEntityId: Slug,
  cardinality: Cardinality,
  /** Atributo FK en la entidad origen. Null en N:M con tabla intermedia. */
  foreignKeyAttributeId: Slug.nullable().default(null),
  /** Tabla puente cuando la cardinalidad es N:M. */
  joinTableName: SqlIdentifier.nullable().default(null),
  onDelete: z.enum(['cascade', 'restrict', 'set-null', 'no-action']),
  description: NonEmptyText,
});

export const IndexDefinition = z.object({
  id: Slug,
  entityId: Slug,
  attributeIds: z.array(Slug).min(1),
  unique: z.boolean().default(false),
  /** Por qué existe: qué consulta acelera. Sin justificación, es ruido. */
  rationale: NonEmptyText,
});

export const DataModel = z.object({
  entities: z.array(Entity).min(1),
  relationships: z.array(Relationship).default([]),
  indexes: z.array(IndexDefinition).default([]),
  confidence: Confidence,
});

export type DataModel = z.infer<typeof DataModel>;
export type Entity = z.infer<typeof Entity>;
export type Attribute = z.infer<typeof Attribute>;
export type Relationship = z.infer<typeof Relationship>;
