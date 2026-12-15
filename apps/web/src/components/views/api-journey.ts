import type { ApiSpec, DataModel, DiscoveryOutput, Endpoint, HttpMethod } from '@idealize/schemas';
import { normalize } from './shared';

export type JourneyStep = DiscoveryOutput['mvpScope']['primaryJourney'][number];

export interface Station {
  step: JourneyStep;
  endpoint: Endpoint | null;
}

/**
 * Qué endpoint hace posible cada paso del recorrido principal.
 *
 * El contrato de A3 no enlaza endpoints con pasos, así que la "línea del
 * recorrido" lo estima con una heurística determinista y explicable:
 *
 * 1. Se reducen ambos textos a raíces: minúsculas, sin tildes, palabras de 4
 *    letras o más que no sean de relleno, cortadas a sus primeras 5 letras
 *    ("rotaciones" y "rotación" comparten "rotac").
 * 2. Del paso se toman la acción y la respuesta del sistema; del endpoint, el
 *    resumen, los segmentos fijos de la ruta y el nombre y la tabla de las
 *    entidades que toca.
 * 3. Puntaje = 2 por cada raíz en común, ± 2 según el verbo con que empieza
 *    la acción: suma si corresponde al método (crear → POST, ver → GET,
 *    cambiar → PATCH o PUT, borrar → DELETE) y resta si se reconoce el verbo
 *    pero el método es otro. Sin verbo reconocido no suma ni resta.
 * 4. Gana el puntaje más alto; si empatan, el endpoint declarado antes. Sin
 *    ninguna raíz en común, o con puntaje final cero o menos, la estación
 *    queda sin endpoint: es preferible un hueco honesto a un enlace inventado.
 */
const RELLENO = new Set([
  'para', 'como', 'cada', 'desde', 'hasta', 'sobre', 'entre', 'este', 'esta', 'estos', 'estas', 'esos', 'esas',
  'quien', 'quienes', 'cual', 'cuales', 'donde', 'cuando', 'porque', 'pero', 'tiene', 'tienen', 'queda', 'quedan',
  'solo', 'todo', 'todos', 'toda', 'todas', 'mismo', 'misma', 'segun', 'sistema', 'suyos', 'suyas', 'propio',
  'propios', 'propia', 'propias', 'despues', 'antes', 'luego', 'with', 'from', 'that', 'this', 'their',
]);

const VERBOS: [RegExp, HttpMethod[]][] = [
  [/^(crea|registr|agreg|anad|pide|pid|solicit|sube|subi|envi|reserv|inscrib|carg|public)/, ['POST']],
  [/^(asign|edit|cambi|actualiz|modific|ajust|marc|aprueb|aprob|confirm|cierr|cerr|reprogram)/, ['PATCH', 'PUT', 'POST']],
  [/^(elimin|borr|cancel|quit|retir)/, ['DELETE', 'PATCH']],
  [/^(ven?$|ver$|mira|abre|abri|consult|list|revis|busc|descarg|export|obtien|recib|muestr)/, ['GET']],
];

export function stems(texto: string): Set<string> {
  return new Set(
    normalize(texto)
      .split(/[^a-z0-9]+/)
      .filter((p) => p.length >= 4 && !RELLENO.has(p))
      .map((p) => p.slice(0, 5)),
  );
}

/** +2 si el verbo de la acción corresponde al método, -2 si no, 0 si el verbo no se reconoce. */
function verbScore(action: string, method: HttpMethod): number {
  const primera = normalize(action).trim().split(/\s+/)[0] ?? '';
  const regla = VERBOS.find(([patron]) => patron.test(primera));
  if (regla === undefined) return 0;
  return regla[1].includes(method) ? 2 : -2;
}

export function scoreStep(step: JourneyStep, endpoint: Endpoint, dataModel?: DataModel): number {
  const delPaso = stems(`${step.action} ${step.systemResponse}`);
  const entidades = (dataModel?.entities ?? [])
    .filter((e) => endpoint.touchesEntityIds.includes(e.id))
    .map((e) => `${e.name} ${e.tableName.replace(/_/g, ' ')}`);
  const segmentos = endpoint.path.split('/').filter((s) => s && !s.startsWith('{'));
  const delEndpoint = stems(
    [endpoint.summary, ...segmentos, ...endpoint.touchesEntityIds.map((id) => id.replace(/-/g, ' ')), ...entidades].join(' '),
  );
  let comunes = 0;
  for (const raiz of delPaso) if (delEndpoint.has(raiz)) comunes++;
  if (comunes === 0) return 0;
  return comunes * 2 + verbScore(step.action, endpoint.method);
}

export function matchJourney(journey: readonly JourneyStep[], spec: ApiSpec, dataModel?: DataModel): Station[] {
  return [...journey]
    .sort((a, b) => a.order - b.order)
    .map((step) => {
      let mejor: Endpoint | null = null;
      let puntaje = 0;
      for (const endpoint of spec.endpoints) {
        const s = scoreStep(step, endpoint, dataModel);
        if (s > puntaje) {
          mejor = endpoint;
          puntaje = s;
        }
      }
      return { step, endpoint: mejor };
    });
}

/** Recurso de un endpoint: el primer segmento fijo de su ruta. */
export function resourceOf(path: string): string {
  return path.split('/').find((s) => s && !s.startsWith('{')) ?? 'raíz';
}

export function groupByResource(spec: ApiSpec): { resource: string; endpoints: Endpoint[] }[] {
  const grupos = new Map<string, Endpoint[]>();
  for (const e of spec.endpoints) {
    const r = resourceOf(e.path);
    grupos.set(r, [...(grupos.get(r) ?? []), e]);
  }
  return [...grupos].map(([resource, endpoints]) => ({ resource, endpoints }));
}

const STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  410: 'Gone',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export const statusText = (status: number) => STATUS_TEXT[status] ?? '';

/** Nombre del estado en español, para leerlo sin saber HTTP. */
const ESTADO_ES: Record<number, string> = {
  200: 'Listo',
  201: 'Creado',
  202: 'Aceptado',
  204: 'Listo, sin contenido',
  400: 'Petición mal formada',
  401: 'Sin sesión iniciada',
  403: 'Sin permiso',
  404: 'No existe',
  409: 'Choca con el estado actual',
  410: 'Ya no está disponible',
  413: 'Demasiado grande',
  415: 'Formato no aceptado',
  422: 'Datos no válidos',
  429: 'Demasiados intentos',
  500: 'Error del servidor',
  503: 'Servicio no disponible',
};

export function statusEs(status: number): string {
  if (ESTADO_ES[status]) return ESTADO_ES[status]!;
  if (status < 300) return 'Listo';
  if (status < 500) return 'Error de la petición';
  return 'Error del servidor';
}
