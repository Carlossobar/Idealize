import { z } from 'zod';
import { NonEmptyText, Slug } from './common.js';

/**
 * Caso de prueba unitaria con trazabilidad al estado aprobado del proyecto.
 *
 * Es la unidad de la etapa 8, «Tests unitarios»: cada caso es la
 * especificación desde la que otra IA escribe la prueba ejecutable, así que
 * trae todos los datos que esa IA necesita sin tener que preguntar.
 *
 * Trazabilidad pertinente: cada caso debe citar al menos un requisito
 * (`requirementIds`) **o** al menos una regla de negocio (`businessRuleIds`);
 * no se exigen ambos. Cada id va donde corresponde: los requisitos en
 * `requirementIds` y las reglas en `businessRuleIds`.
 */
export const UnitTestCase = z
  .object({
    id: Slug,
    title: NonEmptyText,
    description: NonEmptyText,
    /** Requisito(s) funcionales o no funcionales que valida este caso. */
    requirementIds: z.array(Slug).default([]),
    /** Regla(s) de negocio asociada(s), si aplica. */
    businessRuleIds: z.array(Slug).default([]),
    /** Componente, función o comportamiento objetivo. */
    target: NonEmptyText,
    /** Condiciones previas para ejecutar el caso. «Ninguna» si no hay. */
    preconditions: z.array(NonEmptyText).min(1, 'El caso debe declarar sus precondiciones'),
    /** Datos concretos de entrada. */
    inputs: z.array(NonEmptyText).min(1, 'El caso debe declarar sus entradas'),
    /** Resultado esperado y verificable. */
    expectedResult: NonEmptyText,
    /** Casos negativos y límite: qué debe fallar y dónde están los bordes. */
    boundaryCases: z
      .array(NonEmptyText)
      .min(1, 'El caso debe declarar al menos un caso negativo o límite'),
    /** Dependencias funcionales o de infraestructura, cuando corresponda. */
    dependencies: z.array(NonEmptyText).default([]),
    /** Dependencias que deberían simularse, cuando corresponda. */
    mocks: z.array(NonEmptyText).default([]),
    /** Framework recomendado para esta prueba. */
    suggestedFramework: NonEmptyText.default('Vitest'),
    /**
     * Otros ids del estado que el caso cita: casos borde, entidades,
     * endpoints, pantallas o componentes. Un id que no existe es una
     * referencia colgante, y se detecta sin leer la prosa.
     */
    refs: z.array(Slug).default([]),
  })
  .refine(
    (caso) => caso.requirementIds.length + caso.businessRuleIds.length > 0,
    'Un caso unitario debe trazar a al menos un requisito (requirementIds) o una regla de negocio (businessRuleIds)',
  );

export type UnitTestCase = z.infer<typeof UnitTestCase>;

/**
 * Salida de la etapa 8: el plan de pruebas unitarias del producto. Lo produce
 * A7, una persona lo aprueba en su gate y A6 lo vuelca tal cual en
 * `especificacion-producto.md`.
 */
export const UnitTestPlan = z
  .object({
    cases: z.array(UnitTestCase).min(1, 'El plan necesita al menos un caso unitario'),
  })
  .refine(
    (plan) => new Set(plan.cases.map((caso) => caso.id)).size === plan.cases.length,
    'Cada caso unitario necesita un id único',
  );

export type UnitTestPlan = z.infer<typeof UnitTestPlan>;
