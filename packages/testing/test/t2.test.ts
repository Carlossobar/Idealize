import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ApiSpec, DiscoveryOutput } from '@idealize/schemas';
import type { AuthorizationCase, Endpoint, GeneratedTest } from '@idealize/schemas';
import {
  authorizationGaps,
  checkMatrixCoverage,
  deriveAuthorizationMatrix,
  formatCoverage,
  rolesFromDiscovery,
  summarizeMatrix,
  t2ApiTest,
} from '../src/index.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GOLDEN = join(REPO_ROOT, 'packages', 'agents', 'test', 'golden');

const leer = async (carpeta: string) =>
  JSON.parse(
    await readFile(join(GOLDEN, carpeta, 'rotacion-soporte.output.json'), 'utf8'),
  ) as unknown;

const apiSpec = ApiSpec.parse(await leer('a3'));
const discovery = DiscoveryOutput.parse(await leer('a1'));

/** Especificación mínima a medida, para aislar una regla concreta. */
function specCon(endpoints: Partial<Endpoint>[]): ApiSpec {
  return ApiSpec.parse({
    basePath: '/api',
    confidence: 0.9,
    endpoints: endpoints.map((endpoint, indice) => ({
      id: `endpoint-${indice + 1}`,
      method: 'GET',
      path: '/recursos/{recursoId}',
      summary: 'Un endpoint',
      params: [{ name: 'recursoId', in: 'path', type: 'uuid', required: true, description: 'Id' }],
      requestBodyShape: null,
      responses: [{ status: 200, description: 'ok', bodyShape: null }],
      touchesEntityIds: [],
      allowedRoles: [],
      authorizationRule: null,
      ...endpoint,
    })),
  });
}

const privado = (extra: Partial<Endpoint> = {}): Partial<Endpoint> => ({
  allowedRoles: ['supervisor'],
  authorizationRule: 'El usuario debe ser miembro del proyecto dueño del recurso',
  responses: [
    { status: 200, description: 'ok', bodyShape: null },
    { status: 401, description: 'sin sesión', bodyShape: null },
    { status: 403, description: 'sin permiso', bodyShape: null },
  ],
  ...extra,
});

const casosDe = (spec: ApiSpec, roles: string[] = ['supervisor', 'agente']) =>
  deriveAuthorizationMatrix(spec, discovery, { roles });

describe('derivación de la matriz', () => {
  it('prueba los cuatro actores de un endpoint privado', () => {
    const matriz = casosDe(specCon([privado()]));
    expect(matriz.map((caso) => caso.actor)).toEqual([
      'anonimo',
      'rol-no-autorizado',
      'ajeno',
      'propietario',
    ]);
  });

  it('espera 401 sin identidad', () => {
    const caso = casosDe(specCon([privado()])).find((c) => c.actor === 'anonimo')!;
    expect(caso.expectedStatus).toBe(401);
    expect(caso.role).toBeNull();
  });

  it('espera 403 para cada rol que el endpoint no autoriza', () => {
    const matriz = casosDe(specCon([privado()]), ['supervisor', 'agente', 'cliente']);
    const negados = matriz.filter((caso) => caso.actor === 'rol-no-autorizado');
    expect(negados.map((caso) => caso.role)).toEqual(['agente', 'cliente']);
    expect(negados.every((caso) => caso.expectedStatus === 403)).toBe(true);
  });

  it('espera 404 sobre un recurso ajeno cuando el endpoint declara 404', () => {
    const spec = specCon([
      privado({
        responses: [
          { status: 200, description: 'ok', bodyShape: null },
          { status: 401, description: 'sin sesión', bodyShape: null },
          { status: 404, description: 'no existe o no es tuyo', bodyShape: null },
        ],
      }),
    ]);
    const caso = casosDe(spec).find((c) => c.actor === 'ajeno')!;
    expect(caso.expectedStatus).toBe(404);
    expect(caso.reason).toContain('confirmaría que existe');
  });

  it('espera 403 sobre un recurso ajeno cuando el endpoint no declara 404', () => {
    expect(casosDe(specCon([privado()])).find((c) => c.actor === 'ajeno')!.expectedStatus).toBe(403);
  });

  it('no prueba el recurso ajeno si la API no dice qué relación verificar', () => {
    const spec = specCon([privado({ authorizationRule: null })]);
    expect(casosDe(spec).some((caso) => caso.actor === 'ajeno')).toBe(false);
  });

  it('comprueba que el camino legítimo sigue funcionando', () => {
    const spec = specCon([
      privado({
        responses: [
          { status: 201, description: 'creado', bodyShape: null },
          { status: 401, description: 'sin sesión', bodyShape: null },
          { status: 403, description: 'sin permiso', bodyShape: null },
        ],
      }),
    ]);
    const caso = casosDe(spec).find((c) => c.actor === 'propietario')!;
    expect(caso.expectedStatus).toBe(201);
  });

  it('en una colección el caso ajeno espera la respuesta normal, no un rechazo', () => {
    const spec = specCon([privado({ method: 'GET', path: '/rotaciones', params: [] })]);
    const caso = casosDe(spec).find((c) => c.actor === 'ajeno')!;

    // Un listado no puede responder 403 a quien legítimamente ve menos: la
    // autorización se expresa filtrando, y el fallo a buscar es que filtre de menos.
    expect(caso.expectedStatus).toBe(200);
    expect(caso.reason).toContain('no incluya recursos de otro');
  });

  it('no inventa un caso ajeno al crear: todavía no hay recurso de nadie', () => {
    const spec = specCon([privado({ method: 'POST', path: '/rotaciones', params: [] })]);
    const matriz = casosDe(spec);

    expect(matriz.some((caso) => caso.actor === 'ajeno')).toBe(false);
    expect(matriz.map((caso) => caso.actor)).toEqual([
      'anonimo',
      'rol-no-autorizado',
      'propietario',
    ]);
  });

  it('ignora los endpoints públicos: no hay autorización que probar', () => {
    expect(casosDe(specCon([{ allowedRoles: [] }]))).toEqual([]);
  });

  it('toma los roles de las personas del Discovery cuando no se le dan', () => {
    const roles = rolesFromDiscovery(discovery);
    expect(roles.length).toBeGreaterThan(0);
    const matriz = deriveAuthorizationMatrix(apiSpec, discovery);
    for (const caso of matriz.filter((c) => c.actor === 'rol-no-autorizado')) {
      expect(roles).toContain(caso.role);
    }
  });

  it('da ids únicos, que es de lo que depende la verificación de cobertura', () => {
    const matriz = deriveAuthorizationMatrix(apiSpec, discovery);
    const ids = matriz.map((caso) => caso.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('resume la matriz por actor', () => {
    expect(summarizeMatrix(casosDe(specCon([privado()])))).toContain('endpoints privados');
  });
});

describe('huecos de la especificación', () => {
  it('la API aprobada del golden set no tiene huecos de autorización', () => {
    expect(authorizationGaps(apiSpec).map((hueco) => hueco.message)).toEqual([]);
  });

  it('detecta un endpoint privado que no declara 401', () => {
    const spec = specCon([
      privado({
        responses: [
          { status: 200, description: 'ok', bodyShape: null },
          { status: 403, description: 'sin permiso', bodyShape: null },
        ],
      }),
    ]);
    expect(authorizationGaps(spec).map((h) => h.code)).toContain('SIN_401_DECLARADO');
  });

  it('detecta un endpoint que no declara ninguna negativa', () => {
    const spec = specCon([
      privado({
        responses: [
          { status: 200, description: 'ok', bodyShape: null },
          { status: 401, description: 'sin sesión', bodyShape: null },
        ],
      }),
    ]);
    expect(authorizationGaps(spec).map((h) => h.code)).toContain('SIN_NEGATIVA_DECLARADA');
  });

  it('no le exige negativa a una colección, que filtra en vez de rechazar', () => {
    const spec = specCon([
      privado({
        path: '/rotaciones',
        params: [],
        responses: [
          { status: 200, description: 'ok', bodyShape: null },
          { status: 401, description: 'sin sesión', bodyShape: null },
        ],
      }),
    ]);
    expect(authorizationGaps(spec).map((h) => h.code)).not.toContain('SIN_NEGATIVA_DECLARADA');
  });

  it('sí se la exige a un endpoint que identifica un recurso en la ruta', () => {
    const spec = specCon([
      privado({
        responses: [
          { status: 200, description: 'ok', bodyShape: null },
          { status: 401, description: 'sin sesión', bodyShape: null },
        ],
      }),
    ]);
    expect(authorizationGaps(spec).map((h) => h.code)).toContain('SIN_NEGATIVA_DECLARADA');
  });

  it('detecta un endpoint con roles pero sin regla de autorización', () => {
    const spec = specCon([privado({ authorizationRule: null })]);
    expect(authorizationGaps(spec).map((h) => h.code)).toContain('SIN_REGLA_DE_AUTORIZACION');
  });

  it('detecta un endpoint público que igual declara una regla', () => {
    const spec = specCon([{ allowedRoles: [], authorizationRule: 'El usuario debe ser miembro' }]);
    expect(authorizationGaps(spec).map((h) => h.code)).toContain('PUBLICO_CON_REGLA');
  });
});

describe('cobertura de la matriz', () => {
  const matriz: AuthorizationCase[] = casosDe(specCon([privado()]));

  const suite = (ids: string[]): GeneratedTest[] => [
    {
      fileName: 'test/autorizacion.test.ts',
      source: ids.map((id) => `it('[${id}] niega el acceso', async () => {});`).join('\n'),
      covers: ['la matriz de autorización'],
      killsMutants: [],
      rationale: 'Recorre la matriz',
    },
  ];

  it('acepta una suite que cita todos los casos', () => {
    const resultado = checkMatrixCoverage(matriz, suite(matriz.map((caso) => caso.id)));
    expect(resultado.complete).toBe(true);
    expect(resultado.missing).toEqual([]);
  });

  it('rechaza una suite a la que le falta un caso, y dice cuál', () => {
    const ids = matriz.map((caso) => caso.id);
    const resultado = checkMatrixCoverage(matriz, suite(ids.slice(0, -1)));

    expect(resultado.complete).toBe(false);
    expect(resultado.missing.map((caso) => caso.id)).toEqual([ids.at(-1)]);
    expect(formatCoverage(resultado)).toContain(ids.at(-1)!);
  });

  it('avisa de casos citados que la matriz no contiene', () => {
    const resultado = checkMatrixCoverage(matriz, suite([...matriz.map((c) => c.id), 'inventado']));
    expect(resultado.unexpected).toEqual(['inventado']);
  });

  it('no cuenta como cubierto un caso mencionado sin corchetes', () => {
    const files: GeneratedTest[] = [
      {
        fileName: 'test/autorizacion.test.ts',
        source: matriz.map((caso) => `it('${caso.id} sin corchetes', () => {});`).join('\n'),
        covers: ['nada en realidad'],
        killsMutants: [],
        rationale: 'x',
      },
    ];
    expect(checkMatrixCoverage(matriz, files).complete).toBe(false);
  });
});

describe('prompt de T2', () => {
  const input = () =>
    t2ApiTest.buildInput({ apiSpec, discovery, appModule: '../src/app.js' });

  it('le entrega la matriz con el id de cada caso entre corchetes', () => {
    const contenido = t2ApiTest.renderUserContent(input());
    const matriz = deriveAuthorizationMatrix(apiSpec, discovery);
    for (const caso of matriz) expect(contenido).toContain(`\`[${caso.id}]\``);
  });

  it('le dice de dónde importar la app', () => {
    expect(t2ApiTest.renderUserContent(input())).toContain('../src/app.js');
  });

  it('solo le pasa los endpoints que la matriz toca', () => {
    const entrada = input();
    const enMatriz = new Set(entrada.matrix.map((caso) => caso.endpointId));
    expect(entrada.endpoints.map((e) => e.id).sort()).toEqual([...enMatriz].sort());
  });

  it('deja dicho que la matriz no se discute', () => {
    expect(t2ApiTest.stablePrefix).toContain('La matriz no se discute');
  });

  it('prohíbe reutilizar el token del propietario en el caso ajeno', () => {
    expect(t2ApiTest.stablePrefix).toContain('Nunca reutilices el token del propietario');
  });
});
