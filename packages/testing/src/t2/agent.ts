import { T2Input, T2Output, T2_ApiTest } from '@idealize/schemas';
import type {
  ApiSpec,
  AuthorizationCase,
  DiscoveryOutput,
  T2Input as T2InputType,
  T2Output as T2OutputType,
} from '@idealize/schemas';
import type { LlmRouter } from '@idealize/llm';
import { T2_PREFIX } from './prompt.js';
import { deriveAuthorizationMatrix } from './matrix.js';

export interface GenerateApiTestsArgs {
  apiSpec: ApiSpec;
  discovery: DiscoveryOutput;
  /** Módulo desde el que el test importa la app, p. ej. `../src/app.js`. */
  appModule: string;
  existingTests?: readonly { path: string; source: string }[];
  /** Matriz a usar. Por defecto se deriva de la especificación. */
  matrix?: readonly AuthorizationCase[];
}

export const t2ApiTest = {
  contract: T2_ApiTest,
  stablePrefix: T2_PREFIX,

  buildInput(args: GenerateApiTestsArgs): T2InputType {
    const matrix = args.matrix ?? deriveAuthorizationMatrix(args.apiSpec, args.discovery);
    const citados = new Set(matrix.map((caso) => caso.endpointId));

    return T2Input.parse({
      appModule: args.appModule,
      // Solo los endpoints que la matriz toca: los públicos no aportan nada acá.
      endpoints: args.apiSpec.endpoints
        .filter((endpoint) => citados.has(endpoint.id))
        .map((endpoint) => ({
          id: endpoint.id,
          method: endpoint.method,
          path: endpoint.path,
          summary: endpoint.summary,
          allowedRoles: endpoint.allowedRoles,
          authorizationRule: endpoint.authorizationRule,
          requestBodyShape: endpoint.requestBodyShape,
        })),
      roles: args.discovery.targetUsers.personas.map((persona) => ({
        role: persona.role,
        personaId: persona.id,
      })),
      matrix,
      existingTests: args.existingTests ?? [],
    });
  },

  renderUserContent(input: T2InputType): string {
    const porEndpoint = new Map<string, typeof input.matrix>();
    for (const caso of input.matrix) {
      porEndpoint.set(caso.endpointId, [...(porEndpoint.get(caso.endpointId) ?? []), caso]);
    }

    return [
      '# Aplicación bajo prueba',
      '',
      `La app se importa desde \`${input.appModule}\`.`,
      '',
      '# Roles del producto',
      '',
      ...input.roles.map((rol) => `- \`${rol.role}\` (persona ${rol.personaId})`),
      '',
      '# Matriz de autorización',
      '',
      'Escribe exactamente estos casos. El nombre de cada `it` empieza con el id entre corchetes.',
      '',
      ...[...porEndpoint.entries()].flatMap(([endpointId, casos]) => {
        const endpoint = input.endpoints.find((e) => e.id === endpointId);
        return [
          `## ${endpointId} — ${endpoint?.method} ${endpoint?.path}`,
          '',
          endpoint?.summary ?? '',
          `Roles autorizados: ${endpoint?.allowedRoles.join(', ') || '(ninguno)'}`,
          `Regla de autorización: ${endpoint?.authorizationRule ?? '(no declarada)'}`,
          endpoint?.requestBodyShape ? `Cuerpo: ${endpoint.requestBodyShape}` : '',
          '',
          ...casos.map(
            (caso) =>
              `- \`[${caso.id}]\` actor **${caso.actor}**${caso.role ? ` (rol \`${caso.role}\`)` : ''} → espera **${caso.expectedStatus}**. ${caso.reason}`,
          ),
          '',
        ];
      }),
      '# Tests que ya existen',
      '',
      input.existingTests.length === 0
        ? 'Ninguno todavía.'
        : input.existingTests
            .map((test) => `### ${test.path}\n\n\`\`\`ts\n${test.source}\n\`\`\`\n`)
            .join('\n'),
    ].join('\n');
  },
};

/** Pide a T2 la suite que recorre la matriz. La cobertura se verifica aparte. */
export async function generateApiTests(
  router: LlmRouter,
  args: GenerateApiTestsArgs,
): Promise<T2OutputType> {
  const input = t2ApiTest.buildInput(args);
  const { data } = await router.invoke({
    agentId: 'T2_APITEST',
    stablePrefix: t2ApiTest.stablePrefix,
    userContent: t2ApiTest.renderUserContent(input),
    outputSchema: T2Output,
  });
  return data;
}
