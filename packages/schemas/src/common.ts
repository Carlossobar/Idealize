import { z } from 'zod';

/**
 * Identificador estable en kebab-case. Los agentes generan estos ids para
 * entidades, endpoints y pantallas, y las etapas posteriores los referencian.
 * Deben ser deterministas: si A2 crea la entidad `orden-de-compra`, A3 y A4
 * la citan con ese mismo slug.
 */
export const Slug = z
  .string()
  .min(1)
  .max(80)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    'Debe ser kebab-case: minúsculas, dígitos y guiones simples',
  );

/**
 * Identificador físico de base de datos: tabla, columna o índice. Va en
 * snake_case porque es lo que se escribe en el DDL sin necesidad de comillas.
 * Es distinto de `Slug`, que identifica artefactos dentro del estado.
 */
export const SqlIdentifier = z
  .string()
  .min(1)
  .max(63)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Debe ser snake_case: empieza con letra minúscula, luego minúsculas, dígitos o guion bajo',
  );

/** Texto obligatorio, sin espacios al inicio o al final. */
export const NonEmptyText = z.string().trim().min(1);

/** Marca de tiempo ISO-8601 en UTC. */
export const Timestamp = z.iso.datetime();

/** Identificador de usuario de la plataforma (proyecto, actor, corrida). */
export const UserId = z.uuid();

/** Prioridad MoSCoW para requisitos y alcance del MVP. */
export const Priority = z.enum(['must', 'should', 'could', 'wont']);

/** Confianza declarada por un agente sobre su propia salida. */
export const Confidence = z.number().min(0).max(1);

/**
 * Origen de un dato dentro del estado. Es la pieza que sostiene el requisito
 * de trazabilidad: todo artefacto sabe qué agente lo produjo, en qué etapa,
 * en qué corrida y si un humano lo editó después.
 */
export const Provenance = z.object({
  producedBy: NonEmptyText.describe('Id del agente o `human` si fue edición manual'),
  runId: z.uuid(),
  at: Timestamp,
  editedByHuman: z.boolean().default(false),
  editedBy: UserId.nullable().default(null),
});

/** Referencia a otro nodo del estado, para citas cruzadas entre etapas. */
export const StateRef = z.object({
  kind: z.enum([
    'requirement',
    'business-rule',
    'edge-case',
    'entity',
    'attribute',
    'endpoint',
    'screen',
    'architecture',
    'open-question',
  ]),
  id: Slug,
});

export type Slug = z.infer<typeof Slug>;
export type SqlIdentifier = z.infer<typeof SqlIdentifier>;
export type Priority = z.infer<typeof Priority>;
export type Provenance = z.infer<typeof Provenance>;
export type StateRef = z.infer<typeof StateRef>;
