import { A3Input, A3_ApiDesigner, type ApiSpec } from '@idealize/schemas';
import { A3_PREFIX } from '../prompts/a3-apidesigner.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import { block, danglingRefs, requireSection, type Specialist } from '../specialist.js';

/** Extrae los nombres de parámetro de una ruta: `/a/{x}/b/{y}` → ['x', 'y']. */
function pathParams(path: string): string[] {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]!);
}

export const a3ApiDesigner: Specialist<typeof A3Input, typeof A3_ApiDesigner.output> = {
  contract: A3_ApiDesigner,
  stages: A3_ApiDesigner.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A3_PREFIX}`,

  buildInput(state, feedback) {
    return A3Input.parse({
      discovery: requireSection(state, 'discovery', 'A3_APIDESIGNER'),
      dataModel: requireSection(state, 'dataModel', 'A3_APIDESIGNER'),
      feedback,
    });
  },

  renderUserContent(input) {
    return [
      '# Contexto aprobado',
      '',
      'Todo esto fue revisado y aprobado por una persona. Es vinculante: no lo contradigas.',
      '',
      block('Alcance del MVP y recorrido principal', input.discovery.mvpScope),
      block('Roles de los usuarios', {
        personas: input.discovery.targetUsers.personas.map((p) => ({
          id: p.id,
          role: p.role,
          name: p.name,
        })),
      }),
      block('Requisitos y reglas de negocio', {
        requirements: input.discovery.requirements,
        businessRules: input.discovery.businessRules,
      }),
      block('Modelo de datos aprobado', input.dataModel),
      renderFeedback(input.feedback),
      'Produce el objeto JSON con los endpoints: método, ruta, parámetros, cuerpo, respuestas de éxito y de error, roles autorizados y la regla de autorización que el backend debe verificar.',
    ].join('\n');
  },

  postcheck(output: ApiSpec, input) {
    const problemas: string[] = [];
    const entityIds = new Set(input.dataModel.entities.map((e) => e.id));
    const roles = new Set(input.discovery.targetUsers.personas.map((p) => p.role));
    const vistos = new Set<string>();

    for (const endpoint of output.endpoints) {
      const firma = `${endpoint.method} ${endpoint.path}`;
      if (vistos.has(firma))
        problemas.push(`El endpoint "${firma}" está declarado más de una vez.`);
      vistos.add(firma);

      const colgantesEntidad = danglingRefs(endpoint.touchesEntityIds, entityIds);
      if (colgantesEntidad.length > 0) {
        problemas.push(
          `El endpoint "${endpoint.id}" toca entidades que el modelo de datos no declara: ${colgantesEntidad.join(', ')}.`,
        );
      }

      const colgantesRol = danglingRefs(endpoint.allowedRoles, roles);
      if (colgantesRol.length > 0) {
        problemas.push(
          `El endpoint "${endpoint.id}" autoriza roles que ninguna persona declara: ${colgantesRol.join(', ')}.`,
        );
      }

      // Todo parámetro de la ruta tiene que estar declarado como param `path`.
      const declarados = new Set(endpoint.params.filter((p) => p.in === 'path').map((p) => p.name));
      for (const name of pathParams(endpoint.path)) {
        if (!declarados.has(name)) {
          problemas.push(
            `El endpoint "${endpoint.id}" usa "{${name}}" en la ruta pero no lo declara como parámetro.`,
          );
        }
      }

      const estados = endpoint.responses.map((r) => r.status);
      if (!estados.some((status) => status >= 200 && status < 300)) {
        problemas.push(`El endpoint "${endpoint.id}" no declara ninguna respuesta de éxito.`);
      }
      if (!estados.some((status) => status >= 400 && status < 500)) {
        problemas.push(
          `El endpoint "${endpoint.id}" no declara ninguna respuesta de error de cliente: una especificación sin 4xx no es implementable.`,
        );
      }

      // Si el endpoint restringe por rol, la autorización debe validarse en el backend.
      if (endpoint.allowedRoles.length > 0 && endpoint.authorizationRule === null) {
        problemas.push(
          `El endpoint "${endpoint.id}" restringe roles pero no declara regla de autorización: tener sesión no es autorización.`,
        );
      }
    }

    return problemas;
  },
};
