import { z } from 'zod';
import { Confidence, NonEmptyText, Slug } from './common.js';

export const HttpMethod = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export const EndpointParam = z.object({
  name: NonEmptyText,
  in: z.enum(['path', 'query', 'header']),
  type: z.enum(['string', 'number', 'boolean', 'uuid', 'date']),
  required: z.boolean(),
  description: NonEmptyText,
});

/** Respuesta declarada. Cada endpoint debe declarar sus 4xx, no solo el 200. */
export const EndpointResponse = z.object({
  status: z.number().int().min(100).max(599),
  description: NonEmptyText,
  /** Forma del cuerpo, descrita como JSON de ejemplo o referencia a entidad. */
  bodyShape: z.string().nullable().default(null),
});

export const Endpoint = z.object({
  id: Slug,
  method: HttpMethod,
  path: z
    .string()
    .min(1)
    .startsWith('/', 'La ruta debe empezar con /')
    .describe('Ruta con parámetros entre llaves, p. ej. /proyectos/{proyectoId}'),
  summary: NonEmptyText,
  params: z.array(EndpointParam).default([]),
  requestBodyShape: z.string().nullable().default(null),
  responses: z.array(EndpointResponse).min(1),
  /** Entidades del modelo de datos que toca. Ancla la consistencia con A2. */
  touchesEntityIds: z.array(Slug).default([]),
  /** Roles autorizados. Vacío significa endpoint público y explícito. */
  allowedRoles: z.array(Slug).default([]),
  /** Autorización que el backend debe verificar, más allá de tener sesión. */
  authorizationRule: NonEmptyText.nullable().default(null),
});

export const ApiSpec = z.object({
  basePath: z.string().startsWith('/').default('/api'),
  endpoints: z.array(Endpoint).min(1),
  confidence: Confidence,
});

export type ApiSpec = z.infer<typeof ApiSpec>;
export type Endpoint = z.infer<typeof Endpoint>;
export type HttpMethod = z.infer<typeof HttpMethod>;
