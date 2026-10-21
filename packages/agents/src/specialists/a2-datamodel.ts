import { A2Input, A2_DataModel, type DataModel } from '@idealize/schemas';
import { A2_PREFIX } from '../prompts/a2-datamodel.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import { block, requireSection, type Specialist } from '../specialist.js';
import { checkDataModel } from '../validators/data-model-rules.js';

export const a2DataModel: Specialist<typeof A2Input, typeof A2_DataModel.output> = {
  contract: A2_DataModel,
  stages: A2_DataModel.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A2_PREFIX}`,

  buildInput(state, feedback) {
    return A2Input.parse({
      discovery: requireSection(state, 'discovery', 'A2_DATAMODEL'),
      feedback,
    });
  },

  renderUserContent(input) {
    return [
      '# Definición aprobada del producto',
      '',
      'Este contenido fue revisado y aprobado por una persona. Es vinculante.',
      '',
      block('Problema y alcance', {
        problem: input.discovery.problem,
        mvpScope: input.discovery.mvpScope,
      }),
      block('Usuarios objetivo', input.discovery.targetUsers),
      block('Requisitos, reglas de negocio y casos borde', {
        requirements: input.discovery.requirements,
        businessRules: input.discovery.businessRules,
        edgeCases: input.discovery.edgeCases,
      }),
      renderFeedback(input.feedback),
      'Produce el objeto JSON con el modelo físico de base de datos: entidades, atributos tipados, claves primarias, relaciones con su cardinalidad y política de borrado, e índices justificados.',
    ].join('\n');
  },

  /**
   * Las mismas reglas que V1 corre sobre el modelo aprobado (ID-115): una sola
   * definición de qué es un modelo válido, la use el agente o el editor.
   */
  postcheck(output: DataModel) {
    return checkDataModel(output);
  },
};
