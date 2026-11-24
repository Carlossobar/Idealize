import { z } from 'zod';
import { NonEmptyText, Timestamp, UserId } from './common.js';
import { VisualTokens } from './visual-system.js';

/**
 * Fuentes del proyecto: los documentos y los enlaces que el equipo cargó como
 * referencia de la idea. Se numeran en el orden en que llegaron —1, 2, 3…—
 * para que el brief y el copiloto las citen como `[n]`, al estilo de un
 * cuaderno de investigación.
 */
export const SourceKind = z.enum(['document', 'link']);

/** Enlace de referencia, tal como se lista: sin el texto completo. */
export const ProjectLink = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  url: z.url(),
  /** El `<title>` de la página, o el dominio si no tenía. */
  title: NonEmptyText,
  /** Descripción de la página (`meta description` u `og:description`). */
  description: z.string().nullable(),
  textLength: z.number().int().min(1),
  addedBy: UserId,
  addedAt: Timestamp,
});

/** Una fuente numerada, sea documento o enlace. */
export const ProjectSource = z.object({
  /** Número con el que se cita: `[n]`. Estable mientras no se borre una anterior. */
  n: z.number().int().min(1),
  kind: SourceKind,
  id: z.uuid(),
  /** Nombre del archivo o título de la página. */
  name: NonEmptyText,
  /** Solo en enlaces. */
  url: z.url().nullable(),
  addedAt: Timestamp,
});

/** Una idea rescatada de las fuentes, con las fuentes que la respaldan. */
export const SourceInsight = z.object({
  text: NonEmptyText.max(400),
  /** Números de fuente `[n]` que la respaldan. Una idea sin fuente no va. */
  sources: z.array(z.number().int().min(1)).min(1).max(6),
});

/**
 * Brief de fuentes (S1): lo que las fuentes dicen sobre el proyecto, ordenado
 * en lo que les sirve a los agentes. Definición alimenta a A1, arquitectura a
 * A5 y estilo visual a A4. Cada idea cita sus fuentes.
 */
export const SourceBriefContent = z.object({
  /** Dos o tres frases: de qué tratan las fuentes en conjunto. */
  summary: NonEmptyText.max(800),
  definition: z.array(SourceInsight).max(12).default([]),
  architecture: z.array(SourceInsight).max(12).default([]),
  visualStyle: z.array(SourceInsight).max(12).default([]),
  /** Tokens concretos de las fuentes de inspiración: colores, tipografías, forma y densidad. */
  visualTokens: VisualTokens.default({ colors: [], fonts: [], shape: null, density: null }),
  /** Lo que las fuentes contradicen entre sí o con la idea. */
  tensions: z.array(SourceInsight).max(6).default([]),
});

/** El brief guardado, con las fuentes tal como estaban al generarlo. */
export const SourceBrief = z.object({
  projectId: z.uuid(),
  content: SourceBriefContent,
  /** Fuentes numeradas que leyó el agente: las citas se resuelven contra esta lista. */
  sources: z.array(ProjectSource),
  version: z.number().int().min(1),
  generatedBy: UserId,
  generatedAt: Timestamp,
});

/** Lo que S1 recibe: la idea y el texto de cada fuente numerada. */
export const SourceBriefInput = z.object({
  project: z.object({ title: NonEmptyText, rawIdea: NonEmptyText }),
  sources: z
    .array(
      z.object({
        n: z.number().int().min(1),
        kind: SourceKind,
        name: NonEmptyText,
        url: z.string().nullable(),
        text: NonEmptyText,
      }),
    )
    .min(1),
});

/** Lo que C2 recibe para proponer el título del proyecto. */
export const ProjectTitleInput = z.object({
  rawIdea: NonEmptyText,
});

/** Título corto que resume la idea: un nombre, no una frase. */
export const ProjectTitleReply = z.object({
  title: NonEmptyText.max(60),
});

/** Cuerpo de `POST /proyectos/:id/enlaces`. */
export const AddLink = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .transform((url) => (/^https?:\/\//i.test(url) ? url : `https://${url}`))
    .pipe(z.url({ protocol: /^https?$/ })),
});

export type SourceKind = z.infer<typeof SourceKind>;
export type ProjectLink = z.infer<typeof ProjectLink>;
export type ProjectSource = z.infer<typeof ProjectSource>;
export type SourceInsight = z.infer<typeof SourceInsight>;
export type SourceBriefContent = z.infer<typeof SourceBriefContent>;
export type SourceBrief = z.infer<typeof SourceBrief>;
export type SourceBriefInput = z.infer<typeof SourceBriefInput>;
export type ProjectTitleInput = z.infer<typeof ProjectTitleInput>;
export type ProjectTitleReply = z.infer<typeof ProjectTitleReply>;

/**
 * Lo que un modelo a veces agrega a un título aunque se le pida que no:
 * comillas alrededor y punto final.
 */
export function cleanTitle(titulo: string): string {
  return titulo
    .trim()
    .replace(/^["'«“]+|["'»”]+$/g, '')
    .replace(/[.。]+$/, '')
    .replace(/^["'«“]+|["'»”]+$/g, '')
    .trim();
}

/**
 * Título del proyecto sin modelo: la primera frase (o línea) de la idea,
 * cortada en una palabra completa si pasa de 60 caracteres. Es el respaldo
 * cuando C2 no está disponible o falla, y lo que usa el modo demo.
 */
export function titleFromIdea(idea: string): string {
  const MAX_TITULO = 60;
  const primera =
    idea
      .trim()
      .split(/\n|(?<=[.!?])\s/)[0]
      ?.trim()
      .replace(/[.!?]+$/, '') ?? '';
  if (primera.length <= MAX_TITULO) return primera;
  const corte = primera.slice(0, MAX_TITULO + 1);
  const espacio = corte.lastIndexOf(' ');
  return `${(espacio > 20 ? corte.slice(0, espacio) : corte.slice(0, MAX_TITULO)).replace(/[,;:]$/, '')}…`;
}
