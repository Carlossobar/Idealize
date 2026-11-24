import { z } from 'zod';
import { Confidence, NonEmptyText, Slug } from './common.js';
import { VisualSystem } from './visual-system.js';

/** Tono de un estado: cómo se colorea una etiqueta como "Disponible" o "Atrasado". */
export const Tone = z.enum(['exito', 'aviso', 'error', 'neutro']);

/** Un indicador de un tablero: "Préstamos atrasados · 3". */
export const Metric = z.object({
  label: NonEmptyText.max(60),
  value: NonEmptyText.max(24),
  tone: Tone.default('neutro'),
});

/** Una ficha de un catálogo o una grilla: un equipo, un pedido, una persona. */
export const Card = z.object({
  title: NonEmptyText.max(80),
  subtitle: z.string().trim().max(120).nullable().default(null),
  /** Código o dato corto que identifica la ficha, p. ej. "ACT-GPU-004". */
  code: z.string().trim().max(32).nullable().default(null),
  /** Un emoji que represente lo que es, en lugar de una foto. */
  icon: z.string().trim().max(8).nullable().default(null),
  badge: z.object({ text: NonEmptyText.max(40), tone: Tone }).nullable().default(null),
});

/** Campo de un formulario, tal como lo verá la persona. */
export const FormField = z.object({
  label: NonEmptyText.max(80),
  kind: z.enum(['texto', 'numero', 'fecha', 'seleccion', 'area', 'casilla']),
  /** Ejemplo realista del proyecto, no "Lorem ipsum". */
  example: z.string().trim().max(120).nullable().default(null),
});

/**
 * Bloque de una pantalla. `kind`, `label` e hijos dan la estructura (el
 * wireframe); el resto es el contenido de alta fidelidad: textos, campos,
 * columnas y filas de ejemplo con datos del proyecto. Todo es opcional, para
 * que las pantallas aprobadas antes sigan siendo válidas.
 */
export const WireframeBlock = z.object({
  id: Slug,
  kind: z.enum([
    'encabezado',
    'navegacion',
    'formulario',
    'tabla',
    'lista',
    'tarjeta',
    'boton',
    'texto',
    'grafico',
    'modal',
    'metricas',
    'fichas',
  ]),
  label: NonEmptyText,
  /** Bloques anidados, para describir jerarquía sin inventar un DSL de layout. */
  children: z.array(Slug).default([]),
  /** Texto que se ve: un título, un párrafo, la etiqueta del botón. */
  text: z.string().trim().max(400).nullable().default(null),
  /** Botones: el primario es la acción principal de la pantalla. */
  variant: z.enum(['primario', 'secundario', 'peligro']).nullable().default(null),
  /** Formularios. */
  fields: z.array(FormField).max(12).default([]),
  /** Tablas: encabezados y hasta 6 filas de ejemplo, con tantas celdas como columnas. */
  columns: z.array(NonEmptyText.max(40)).max(8).default([]),
  rows: z.array(z.array(z.string().trim().max(60))).max(6).default([]),
  /** Listas, navegación y tarjetas: los elementos que se ven. */
  items: z.array(NonEmptyText.max(120)).max(10).default([]),
  /** Tableros (`metricas`): los indicadores. */
  metrics: z.array(Metric).max(6).default([]),
  /** Catálogos y grillas (`fichas`): las fichas de ejemplo. */
  cards: z.array(Card).max(9).default([]),
  /** Pantalla a la que lleva al pulsarlo: hace navegable el prototipo. */
  navigatesTo: Slug.nullable().default(null),
});

export const Screen = z.object({
  id: Slug,
  name: NonEmptyText,
  route: z.string().startsWith('/'),
  purpose: NonEmptyText,
  /**
   * Cómo se organiza la pantalla: un catálogo de fichas, un tablero con
   * indicadores, una lista con su detalle, un formulario centrado… Cada
   * pantalla elige el suyo. `null` en propuestas anteriores.
   */
  pattern: z
    .enum(['catalogo', 'tablero', 'lista-detalle', 'tabla', 'formulario', 'ficha', 'calendario', 'inicio'])
    .nullable()
    .default(null),
  /** Roles que ven la pantalla. El backend debe validar lo mismo (no solo la UI). */
  visibleToRoles: z.array(Slug).min(1),
  blocks: z.array(WireframeBlock).default([]),
  /** Endpoints que la pantalla consume. Ancla la consistencia con A3. */
  consumesEndpointIds: z.array(Slug).default([]),
  /** Entidades que muestra o edita. Ancla la consistencia con A2. */
  showsEntityIds: z.array(Slug).default([]),
});

/** Arista del mapa de navegación. */
export const NavigationEdge = z.object({
  fromScreenId: Slug,
  toScreenId: Slug,
  trigger: NonEmptyText.describe('Qué acción del usuario provoca la transición'),
});

export const UxSpec = z.object({
  screens: z.array(Screen).min(1),
  navigation: z.array(NavigationEdge).default([]),
  entryScreenId: Slug,
  /** Sistema visual propio del proyecto. `null` en propuestas anteriores a él. */
  visualSystem: VisualSystem.nullable().default(null),
  confidence: Confidence,
});

export type UxSpec = z.infer<typeof UxSpec>;
export type Screen = z.infer<typeof Screen>;
export type WireframeBlock = z.infer<typeof WireframeBlock>;
export type FormField = z.infer<typeof FormField>;
export type Tone = z.infer<typeof Tone>;
export type ScreenPattern = NonNullable<Screen['pattern']>;
