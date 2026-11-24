import { A7Input, A7_UnitTests, type UnitTestPlan } from '@idealize/schemas';
import { A7_PREFIX } from '../prompts/a7-unit-tests.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import { block, requireSection, type Specialist } from '../specialist.js';
import { citableIds, unitTraceabilityIssues } from './a6-templates.js';

/**
 * A7 UnitTests, la etapa 8. Especifica los casos de prueba unitaria trazados
 * a requisitos y reglas de negocio aprobados; A6 los vuelca después en
 * `especificacion-producto.md` sin redactarlos de nuevo.
 */
export const a7UnitTests: Specialist<typeof A7Input, typeof A7_UnitTests.output> = {
  contract: A7_UnitTests,
  stages: A7_UnitTests.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A7_PREFIX}`,

  buildInput(state, feedback) {
    return A7Input.parse({
      discovery: requireSection(state, 'discovery', 'A7_UNITTESTS'),
      dataModel: requireSection(state, 'dataModel', 'A7_UNITTESTS'),
      apiSpec: requireSection(state, 'apiSpec', 'A7_UNITTESTS'),
      architecture: requireSection(state, 'architecture', 'A7_UNITTESTS'),
      feedback,
    });
  },

  /**
   * Las reglas, los requisitos y los casos borde van completos: son lo que se
   * prueba. Del modelo, la API y la arquitectura basta con la forma y los ids.
   */
  renderUserContent(input) {
    return [
      '# Contexto aprobado del producto',
      '',
      'Todo este contenido fue revisado y aprobado por una persona. Es vinculante.',
      '',
      block('Requisitos', input.discovery.requirements),
      block('Reglas de negocio', input.discovery.businessRules),
      block('Casos borde', input.discovery.edgeCases),
      block(
        'Roles',
        input.discovery.targetUsers.personas.map((p) => ({ id: p.id, role: p.role })),
      ),
      block('Modelo físico de base de datos', {
        entities: input.dataModel.entities.map((e) => ({
          id: e.id,
          tableName: e.tableName,
          attributes: e.attributes.map((a) => ({
            id: a.id,
            column: a.name,
            type: a.type,
            nullable: a.nullable,
            unique: a.unique,
            enumValues: a.enumValues,
          })),
        })),
      }),
      block(
        'Endpoints',
        input.apiSpec.endpoints.map((e) => ({
          id: e.id,
          method: e.method,
          path: e.path,
          summary: e.summary,
          allowedRoles: e.allowedRoles,
        })),
      ),
      block('Arquitectura', {
        selectedId: input.architecture.selectedId,
        components: input.architecture.components.map((c) => ({
          id: c.id,
          name: c.name,
          responsibility: c.responsibility,
          technology: c.technology,
        })),
      }),
      renderFeedback(input.feedback),
      'Devuelve el objeto JSON con `cases`. Cada caso incluye `id`, `title`, `description`, `requirementIds`, `businessRuleIds`, `target`, `preconditions`, `inputs`, `expectedResult`, `boundaryCases`, `dependencies`, `mocks`, `suggestedFramework` y `refs`, y traza a al menos un requisito en `requirementIds` o una regla de negocio en `businessRuleIds`.',
    ].join('\n');
  },

  postcheck(output: UnitTestPlan, input) {
    const problemas: string[] = [];

    for (const problema of unitTraceabilityIssues(output.cases, input.discovery)) {
      problemas.push(`Trazabilidad inválida: ${problema}.`);
    }

    const existentes = citableIds({ ...input, uxSpec: null });
    for (const caso of output.cases) {
      for (const citado of caso.refs) {
        if (!existentes.has(citado)) {
          problemas.push(
            `El caso "${caso.id}" cita "${citado}" en refs, que no existe en el estado aprobado.`,
          );
        }
      }
    }

    return problemas;
  },
};
