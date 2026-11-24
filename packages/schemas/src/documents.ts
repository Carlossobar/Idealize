import { z } from 'zod';
import { NonEmptyText, Slug, Timestamp } from './common.js';

/**
 * Los dos Markdown finales. El criterio de aceptación del curso es que sean
 * autocontenidos: una IA externa sin contexto previo debe poder implementar el
 * producto solo con estos archivos.
 */
export const DocumentKind = z.enum(['especificacion-producto', 'arquitectura']);

export const GeneratedDocument = z.object({
  kind: DocumentKind,
  fileName: NonEmptyText,
  markdown: NonEmptyText.min(
    500,
    'Un documento final por debajo de 500 caracteres está incompleto',
  ),
  generatedAt: Timestamp,
  /** Etapas cuyo contenido quedó volcado en este documento. */
  coversStages: z.array(NonEmptyText).min(1),
  /**
   * Chequeo de autocontención de A6: referencias que el documento hace a
   * información que no incluye. Debe quedar vacío para poder entregar.
   */
  danglingReferences: z.array(NonEmptyText).default([]),
});

export const GeneratedDocuments = z.object({
  documents: z.array(GeneratedDocument).length(2, 'Se generan exactamente dos documentos'),
});

export type GeneratedDocument = z.infer<typeof GeneratedDocument>;
export type GeneratedDocuments = z.infer<typeof GeneratedDocuments>;

/** Paso de la estrategia de testing o del plan, anclado a ids del estado. */
const PasoConReferencias = z.object({
  description: NonEmptyText,
  /**
   * Ids que el paso cita: requisitos, reglas, casos borde, entidades,
   * endpoints, pantallas o componentes. Un id que no existe es una
   * referencia colgante, y se detecta sin leer la prosa.
   */
  refs: z.array(Slug).default([]),
});

/**
 * Caso de prueba unitaria con trazabilidad al estado aprobado del proyecto.
 *
 * Es el formato único de `testingStrategy.unit`: el formato simple (solo
 * `description` + `refs`) no puede usarse para casos unitarios porque omite los
 * campos que la IA implementadora necesita para escribir la prueba ejecutable.
 *
 * Trazabilidad pertinente: cada caso debe citar al menos un requisito
 * (`requirementIds`) **o** al menos una regla de negocio (`businessRuleIds`);
 * no se exigen ambos. Cada id va donde corresponde: los requisitos en
 * `requirementIds` y las reglas en `businessRuleIds`.
 */
export const UnitTestCase = PasoConReferencias.extend({
  id: Slug,
  title: NonEmptyText,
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
}).refine(
  (caso) => caso.requirementIds.length + caso.businessRuleIds.length > 0,
  'Un caso unitario debe trazar a al menos un requisito (requirementIds) o una regla de negocio (businessRuleIds)',
);

export type UnitTestCase = z.infer<typeof UnitTestCase>;

/**
 * Lo que redacta A6. Los dos Markdown vuelcan las secciones aprobadas con una
 * plantilla, sin pasar por el modelo; A6 escribe solo lo que no está en
 * ninguna sección. Antes transcribía todo y era el 38 % del costo de una
 * corrida, casi entero en tokens de salida.
 */
export const DocumentNarrative = z.object({
  /** Qué es el producto, para quién y cuál es su recorrido principal. */
  overview: NonEmptyText,
  /** Orden sugerido de construcción, de la base de datos a las pantallas. */
  implementationPlan: z
    .array(PasoConReferencias.extend({ title: NonEmptyText }))
    .min(1, 'El plan de implementación necesita al menos un paso'),
  testingStrategy: z.object({
    /**
     * Solo formato estructurado (`UnitTestCase`): el formato simple de
     * `description` + `refs` no se acepta para casos unitarios porque omite los
     * campos obligatorios que la IA implementadora necesita.
     */
    unit: z.array(UnitTestCase).min(1),
    integration: z.array(PasoConReferencias).min(1),
    e2e: z.array(PasoConReferencias).min(1),
    edgeCases: z.array(PasoConReferencias).min(1),
  }),
  /** Cómo se reparten endpoints, pantallas y reglas entre los componentes. */
  architectureNotes: NonEmptyText,
});

export type DocumentNarrative = z.infer<typeof DocumentNarrative>;
