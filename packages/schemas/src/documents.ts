import { z } from 'zod';
import { NonEmptyText, Slug, Timestamp } from './common.js';

/**
 * Los Markdown finales. El criterio de aceptación del curso es que sean
 * autocontenidos: una IA externa sin contexto previo debe poder implementar el
 * producto solo con estos archivos. `diseno` es `design.md`: el sistema visual
 * y las pantallas tal como se aprobaron en la etapa de frontend.
 */
export const DocumentKind = z.enum(['especificacion-producto', 'arquitectura', 'diseno']);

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
  // Hoy se generan tres; se aceptan dos para poder leer las entregas
  // aprobadas antes de `design.md`. El postcheck de A6 exige los tres.
  documents: z
    .array(GeneratedDocument)
    .min(2, 'Se generan al menos dos documentos')
    .max(3, 'Se generan como mucho tres documentos'),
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
 * Lo que redacta A6. Los Markdown vuelcan las secciones aprobadas con una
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
    // Sin `unit`: los casos unitarios son la etapa 8 (`unitTests`), que A7
    // produce y una persona aprueba antes de que A6 los vuelque.
    integration: z.array(PasoConReferencias).min(1),
    e2e: z.array(PasoConReferencias).min(1),
    edgeCases: z.array(PasoConReferencias).min(1),
  }),
  /** Cómo se reparten endpoints, pantallas y reglas entre los componentes. */
  architectureNotes: NonEmptyText,
});

export type DocumentNarrative = z.infer<typeof DocumentNarrative>;
