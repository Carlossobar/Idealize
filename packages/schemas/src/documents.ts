import { z } from 'zod';
import { NonEmptyText, Timestamp } from './common.js';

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
