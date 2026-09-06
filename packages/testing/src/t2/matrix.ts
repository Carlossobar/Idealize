import type { ApiSpec, AuthorizationCase, DiscoveryOutput, Endpoint } from '@idealize/schemas';

/**
 * Derivación de la matriz de autorización.
 *
 * La matriz es **código determinista y no un agente**, a propósito. Si un
 * modelo decidiera qué combinaciones probar, un caso que se saltara sería un
 * agujero de autorización que nadie vería: el test que falta no falla. Lo que
 * sí le queda al agente T2 es redactar los casos como tests de Supertest, con
 * sus fixtures y sus payloads, que es donde hace falta criterio.
 *
 * Las cuatro filas por endpoint privado son las cuatro formas en que se lo
 * puede llamar, y cada una tiene una respuesta correcta distinta:
 *
 * | actor              | qué prueba                                    |
 * |--------------------|-----------------------------------------------|
 * | anónimo            | que exista autenticación                      |
 * | rol no autorizado  | que el rol se verifique, no solo la sesión    |
 * | ajeno              | que la pertenencia del recurso se verifique   |
 * | propietario        | que el camino legítimo siga funcionando       |
 *
 * La tercera es la que atrapa el fallo real: casi todos los backends que
 * comprueban la sesión olvidan comprobar de quién es el recurso.
 */

/** Estado de éxito declarado por el endpoint, o 200 si no declaró ninguno. */
function successStatus(endpoint: Endpoint): number {
  const exito = endpoint.responses.find(
    (response) => response.status >= 200 && response.status < 300,
  );
  return exito?.status ?? 200;
}

function declara(endpoint: Endpoint, status: number): boolean {
  return endpoint.responses.some((response) => response.status === status);
}

/**
 * Qué debe responder un endpoint ante un recurso ajeno.
 *
 * Ocultar existencia gana: si el endpoint declara 404, saber que el recurso
 * existe ya es una fuga, y responder 403 la confirma. Solo si no declaró 404
 * se espera 403.
 */
function estadoParaAjeno(endpoint: Endpoint): { status: number; reason: string } {
  if (esLecturaDeColeccion(endpoint)) {
    return {
      status: successStatus(endpoint),
      reason:
        'Es una colección: la respuesta es correcta, y lo que se comprueba es que no incluya recursos de otro. Un listado que filtra de menos es la fuga más fácil de pasar por alto.',
    };
  }

  if (declara(endpoint, 404)) {
    return {
      status: 404,
      reason:
        'El recurso es de otro y el endpoint declara 404: responder 403 confirmaría que existe.',
    };
  }
  return {
    status: 403,
    reason: 'El usuario tiene un rol autorizado, pero el recurso no le pertenece.',
  };
}

/** Endpoint que no restringe roles: es público y explícito. */
function esPublico(endpoint: Endpoint): boolean {
  return endpoint.allowedRoles.length === 0;
}

/** La ruta nombra un recurso concreto, no una colección. */
function identificaRecurso(endpoint: Endpoint): boolean {
  return endpoint.path.includes('{');
}

/**
 * Lectura de una colección.
 *
 * La distinción importa porque cambia qué es "denegar". `GET /rotaciones` no
 * puede responder 403 a un usuario legítimo que simplemente ve menos: la
 * autorización de un listado se expresa **filtrando** lo que devuelve. Exigirle
 * un 403 sería pedirle que rompa el caso de uso normal, y el fallo real que hay
 * que buscar ahí es el contrario: que la lista filtre de menos y deje ver
 * recursos de otro.
 */
function esLecturaDeColeccion(endpoint: Endpoint): boolean {
  return !identificaRecurso(endpoint) && endpoint.method === 'GET';
}

/**
 * Si tiene sentido probar el acceso a algo ajeno.
 *
 * Hace falta que exista un "algo": un recurso nombrado en la ruta, o una
 * colección que se lee. Un POST a una colección no tiene recurso ajeno al que
 * acceder —todavía no existe lo que se está creando—, así que un caso ajeno ahí
 * no probaría nada y solo ensuciaría la matriz.
 */
function admiteCasoAjeno(endpoint: Endpoint): boolean {
  return identificaRecurso(endpoint) || esLecturaDeColeccion(endpoint);
}

export interface DeriveOptions {
  /** Roles del producto. Por defecto, los de las personas del Discovery. */
  roles?: readonly string[];
}

/** Roles declarados por las personas objetivo. */
export function rolesFromDiscovery(discovery: DiscoveryOutput): string[] {
  return [...new Set(discovery.targetUsers.personas.map((persona) => persona.role))];
}

export function deriveAuthorizationMatrix(
  apiSpec: ApiSpec,
  discovery: DiscoveryOutput,
  options: DeriveOptions = {},
): AuthorizationCase[] {
  const roles = options.roles ?? rolesFromDiscovery(discovery);
  const casos: AuthorizationCase[] = [];

  for (const endpoint of apiSpec.endpoints) {
    if (esPublico(endpoint)) continue;

    const base = { endpointId: endpoint.id, method: endpoint.method, path: endpoint.path };

    casos.push({
      ...base,
      id: `${endpoint.id}-anonimo`,
      actor: 'anonimo',
      role: null,
      expectedStatus: 401,
      reason: 'Sin identidad no se puede saber si el usuario está autorizado.',
    });

    for (const role of roles) {
      if (endpoint.allowedRoles.includes(role)) continue;
      casos.push({
        ...base,
        id: `${endpoint.id}-rol-${role}`,
        actor: 'rol-no-autorizado',
        role,
        expectedStatus: 403,
        reason: `El rol "${role}" no está autorizado en este endpoint: tener sesión no basta.`,
      });
    }

    const autorizado = endpoint.allowedRoles[0];
    if (autorizado === undefined) continue;

    // Solo tiene sentido probar el recurso ajeno si el endpoint declaró qué
    // relación verificar y si hay algo ajeno a lo que acceder.
    if (endpoint.authorizationRule !== null && admiteCasoAjeno(endpoint)) {
      const ajeno = estadoParaAjeno(endpoint);
      casos.push({
        ...base,
        id: `${endpoint.id}-ajeno`,
        actor: 'ajeno',
        role: autorizado,
        expectedStatus: ajeno.status,
        reason: ajeno.reason,
      });
    }

    casos.push({
      ...base,
      id: `${endpoint.id}-propietario`,
      actor: 'propietario',
      role: autorizado,
      expectedStatus: successStatus(endpoint),
      reason: 'El camino legítimo tiene que seguir funcionando después de tanta negativa.',
    });
  }

  return casos;
}

export type GapCode =
  | 'SIN_401_DECLARADO'
  | 'SIN_NEGATIVA_DECLARADA'
  | 'SIN_REGLA_DE_AUTORIZACION'
  | 'PUBLICO_CON_REGLA';

export interface AuthorizationGap {
  code: GapCode;
  endpointId: string;
  message: string;
}

/**
 * Huecos de la especificación que impiden escribir la matriz completa.
 *
 * Corre antes que el agente y sin gastar un token: si la API no declara qué
 * responde ante un acceso no autorizado, los tests no pueden afirmar nada y el
 * problema está en la especificación, no en la suite.
 */
export function authorizationGaps(apiSpec: ApiSpec): AuthorizationGap[] {
  const huecos: AuthorizationGap[] = [];

  for (const endpoint of apiSpec.endpoints) {
    if (esPublico(endpoint)) {
      if (endpoint.authorizationRule !== null) {
        huecos.push({
          code: 'PUBLICO_CON_REGLA',
          endpointId: endpoint.id,
          message: `"${endpoint.id}" no restringe roles pero declara una regla de autorización: o es público, o no lo es.`,
        });
      }
      continue;
    }

    if (!declara(endpoint, 401)) {
      huecos.push({
        code: 'SIN_401_DECLARADO',
        endpointId: endpoint.id,
        message: `"${endpoint.id}" restringe roles pero no declara 401: no está dicho qué pasa sin identidad.`,
      });
    }

    // A un listado no se le exige negativa: filtra en vez de rechazar.
    if (!esLecturaDeColeccion(endpoint) && !declara(endpoint, 403) && !declara(endpoint, 404)) {
      huecos.push({
        code: 'SIN_NEGATIVA_DECLARADA',
        endpointId: endpoint.id,
        message: `"${endpoint.id}" identifica un recurso en la ruta y no declara 403 ni 404: no está dicho qué pasa con una identidad sin permiso sobre él.`,
      });
    }

    if (endpoint.authorizationRule === null) {
      huecos.push({
        code: 'SIN_REGLA_DE_AUTORIZACION',
        endpointId: endpoint.id,
        message: `"${endpoint.id}" restringe roles pero no dice qué relación con el recurso hay que verificar: no se puede probar el acceso a un recurso ajeno.`,
      });
    }
  }

  return huecos;
}

/** Resumen de la matriz por tipo de actor, para el log del CLI. */
export function summarizeMatrix(matrix: readonly AuthorizationCase[]): string {
  const porActor = new Map<string, number>();
  for (const caso of matrix) {
    porActor.set(caso.actor, (porActor.get(caso.actor) ?? 0) + 1);
  }

  const endpoints = new Set(matrix.map((caso) => caso.endpointId)).size;
  const filas = [...porActor.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([actor, total]) => `  ${actor.padEnd(18)} ${String(total).padStart(3)}`);

  return [`${matrix.length} casos sobre ${endpoints} endpoints privados`, ...filas].join('\n');
}
