import { z } from 'zod';
import { Confidence, NonEmptyText, Slug } from './common.js';

/** Bloque de un wireframe de baja fidelidad. Sin estilos: solo estructura. */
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
  ]),
  label: NonEmptyText,
  /** Bloques anidados, para describir jerarquía sin inventar un DSL de layout. */
  children: z.array(Slug).default([]),
});

export const Screen = z.object({
  id: Slug,
  name: NonEmptyText,
  route: z.string().startsWith('/'),
  purpose: NonEmptyText,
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
  confidence: Confidence,
});

export type UxSpec = z.infer<typeof UxSpec>;
export type Screen = z.infer<typeof Screen>;
