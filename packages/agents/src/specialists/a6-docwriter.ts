import {
  A6Input,
  A6_DocWriter,
  GeneratedDocuments,
  type GeneratedDocument,
} from '@idealize/schemas';
import { A6_PREFIX } from '../prompts/a6-docwriter.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import { block, requireSection, type Specialist } from '../specialist.js';
import { projectGraph } from '../validators/rules.js';
import { answeredQuestions, projectDigest } from '../validators/validator.js';
import {
  approvedSections,
  architectureMarkdown,
  danglingNarrativeRefs,
  productSpecMarkdown,
} from './a6-templates.js';
import { designMarkdown } from './a6-design.js';

/**
 * A6 DocWriter. El modelo redacta solo el resumen, el plan, la estrategia de
 * testing (sin las unitarias, que son la etapa 8) y las notas de arquitectura; `assemble` los intercala en las
 * plantillas, que vuelcan las secciones aprobadas tal cual.
 */
export const a6DocWriter: Specialist<
  typeof A6Input,
  typeof A6_DocWriter.output,
  typeof GeneratedDocuments
> = {
  contract: A6_DocWriter,
  stages: A6_DocWriter.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A6_PREFIX}`,
  stageOutput: GeneratedDocuments,

  buildInput(state, feedback) {
    // Asegurar que todas las etapas previas obligatorias estén aprobadas
    requireSection(state, 'discovery', 'A6_DOCWRITER');
    requireSection(state, 'dataModel', 'A6_DOCWRITER');
    requireSection(state, 'apiSpec', 'A6_DOCWRITER');
    requireSection(state, 'uxSpec', 'A6_DOCWRITER');
    requireSection(state, 'architecture', 'A6_DOCWRITER');
    requireSection(state, 'unitTests', 'A6_DOCWRITER');

    return A6Input.parse({
      state,
      feedback,
    });
  },

  /**
   * Las piezas que redacta no necesitan cada descripción de cada columna: con
   * la forma del proyecto y sus ids le basta. Es el mismo resumen que leen los
   * validadores, y la tercera parte de lo que A6 recibía antes.
   */
  renderUserContent(input) {
    const respondidas = answeredQuestions(input.state);

    return [
      `# Proyecto: ${input.state.meta.title}`,
      '',
      projectDigest(projectGraph('final-review', input.state, null)),
      block('Decisión de arquitectura', input.state.architecture!.value),
      '## Decisiones que el usuario tomó',
      '',
      respondidas.length === 0
        ? 'Ninguna.'
        : respondidas
            .map((question) => `- ${question.question}\n  Respuesta: ${question.answer}`)
            .join('\n'),
      '',
      renderFeedback(input.feedback),
      'Devuelve el objeto JSON con `overview`, `implementationPlan`, `testingStrategy` y `architectureNotes`. En `testingStrategy` van `integration`, `e2e` y `edgeCases`: las pruebas unitarias ya están aprobadas y no se redactan de nuevo.',
    ].join('\n');
  },

  assemble(narrative, input) {
    const sections = approvedSections(input.state);
    const generatedAt = new Date().toISOString();
    const documents: GeneratedDocument[] = [
      {
        kind: 'especificacion-producto',
        fileName: 'especificacion-producto.md',
        markdown: productSpecMarkdown(sections, narrative),
        generatedAt,
        coversStages: [
          'problem-definition',
          'target-users',
          'mvp-scope',
          'data-model',
          'api-design',
          'frontend-design',
          'unit-tests',
        ],
        danglingReferences: danglingNarrativeRefs(narrative, sections),
      },
      {
        kind: 'arquitectura',
        fileName: 'arquitectura.md',
        markdown: architectureMarkdown(sections, narrative),
        generatedAt,
        coversStages: ['architecture'],
        danglingReferences: [],
      },
      {
        kind: 'diseno',
        fileName: 'design.md',
        markdown: designMarkdown(sections),
        generatedAt,
        coversStages: ['frontend-design'],
        danglingReferences: [],
      },
    ];
    return { documents };
  },

  postcheck(output: GeneratedDocuments, input) {
    const problemas: string[] = [];

    if (output.documents.length !== 3) {
      problemas.push(
        `Se esperaban exactamente 3 documentos, pero se recibieron ${output.documents.length}.`,
      );
      return problemas;
    }

    const docSpec = output.documents.find((d) => d.kind === 'especificacion-producto');
    const docArch = output.documents.find((d) => d.kind === 'arquitectura');

    if (!docSpec) {
      problemas.push('Falta el documento con kind "especificacion-producto".');
    } else {
      if (docSpec.fileName !== 'especificacion-producto.md') {
        problemas.push(
          `El nombre de archivo para "especificacion-producto" debe ser "especificacion-producto.md", se recibió "${docSpec.fileName}".`,
        );
      }

      if (docSpec.danglingReferences.length > 0) {
        problemas.push(
          `"especificacion-producto.md" tiene referencias colgantes: ${docSpec.danglingReferences.join(', ')}.`,
        );
      }

      // Verificación de Estrategia de Testing en especificacion-producto.md
      const mdLower = docSpec.markdown.toLowerCase();
      const hasTestingStrategy =
        (mdLower.includes('testing') || mdLower.includes('pruebas')) &&
        (mdLower.includes('unitaria') || mdLower.includes('integraci') || mdLower.includes('e2e'));

      if (!hasTestingStrategy) {
        problemas.push(
          '"especificacion-producto.md" debe incluir un párrafo o sección dedicada a la estrategia de testing (pruebas unitarias, integración/API, E2E).',
        );
      }

      // Comprobar que mencione entidades y endpoints clave del estado
      if (input.state.dataModel) {
        for (const entity of input.state.dataModel.value.entities) {
          if (
            !docSpec.markdown.includes(entity.tableName) &&
            !docSpec.markdown.includes(entity.name)
          ) {
            problemas.push(
              `"especificacion-producto.md" no menciona la entidad/tabla "${entity.name}" (${entity.tableName}) del modelo de datos.`,
            );
          }
        }
      }

      if (input.state.apiSpec) {
        for (const ep of input.state.apiSpec.value.endpoints) {
          if (!docSpec.markdown.includes(ep.path)) {
            problemas.push(
              `"especificacion-producto.md" no incluye el endpoint "${ep.method} ${ep.path}".`,
            );
          }
        }
      }
    }

    if (!docArch) {
      problemas.push('Falta el documento con kind "arquitectura".');
    } else {
      if (docArch.fileName !== 'arquitectura.md') {
        problemas.push(
          `El nombre de archivo para "arquitectura" debe ser "arquitectura.md", se recibió "${docArch.fileName}".`,
        );
      }

      if (docArch.danglingReferences.length > 0) {
        problemas.push(
          `"arquitectura.md" tiene referencias colgantes: ${docArch.danglingReferences.join(', ')}.`,
        );
      }

      // Comprobar que mencione la arquitectura seleccionada y componentes
      if (input.state.architecture) {
        const arch = input.state.architecture.value;
        if (!docArch.markdown.toLowerCase().includes(arch.selectedId.toLowerCase())) {
          problemas.push(
            `"arquitectura.md" no menciona el identificador de la arquitectura seleccionada "${arch.selectedId}".`,
          );
        }

        for (const comp of arch.components) {
          if (!docArch.markdown.includes(comp.name) && !docArch.markdown.includes(comp.id)) {
            problemas.push(
              `"arquitectura.md" no menciona el componente "${comp.name}" (${comp.id}).`,
            );
          }
        }
      }
    }

    const docDiseno = output.documents.find((d) => d.kind === 'diseno');
    if (!docDiseno) {
      problemas.push('Falta el documento con kind "diseno" (design.md).');
    } else {
      if (docDiseno.fileName !== 'design.md') {
        problemas.push(
          `El nombre de archivo para "diseno" debe ser "design.md", se recibió "${docDiseno.fileName}".`,
        );
      }
      // Lo aprobado en el frontend tiene que llegar entero: cada pantalla y
      // cada color de la paleta.
      const ux = input.state.uxSpec?.value;
      for (const pantalla of ux?.screens ?? []) {
        if (!docDiseno.markdown.includes(pantalla.route)) {
          problemas.push(
            `"design.md" no incluye la pantalla "${pantalla.name}" (${pantalla.route}).`,
          );
        }
      }
      for (const color of Object.values(ux?.visualSystem?.palette ?? {})) {
        if (!docDiseno.markdown.includes(color.hex)) {
          problemas.push(`"design.md" no incluye el color ${color.hex} de la paleta.`);
        }
      }
    }

    return problemas;
  },
};
