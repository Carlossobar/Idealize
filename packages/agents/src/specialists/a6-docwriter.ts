import {
  A6Input,
  A6_DocWriter,
  type GeneratedDocuments,
} from '@idealize/schemas';
import { A6_PREFIX } from '../prompts/a6-docwriter.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import { block, requireSection, type Specialist } from '../specialist.js';

export const a6DocWriter: Specialist<typeof A6Input, typeof A6_DocWriter.output> = {
  contract: A6_DocWriter,
  stages: A6_DocWriter.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A6_PREFIX}`,

  buildInput(state, feedback) {
    // Asegurar que todas las etapas previas obligatorias estén aprobadas
    requireSection(state, 'discovery', 'A6_DOCWRITER');
    requireSection(state, 'dataModel', 'A6_DOCWRITER');
    requireSection(state, 'apiSpec', 'A6_DOCWRITER');
    requireSection(state, 'uxSpec', 'A6_DOCWRITER');
    requireSection(state, 'architecture', 'A6_DOCWRITER');

    return A6Input.parse({
      state,
      feedback,
    });
  },

  renderUserContent(input) {
    const discovery = input.state.discovery!.value;
    const dataModel = input.state.dataModel!.value;
    const apiSpec = input.state.apiSpec!.value;
    const uxSpec = input.state.uxSpec!.value;
    const architecture = input.state.architecture!.value;

    return [
      `# Estado consolidado del proyecto: ${input.state.meta.title}`,
      '',
      'A continuación se presentan todas las secciones aprobadas por el usuario a lo largo de las etapas previas.',
      'Tu objetivo es compilar los dos documentos Markdown finales: "especificacion-producto.md" y "arquitectura.md", completamente autocontenidos.',
      '',
      block('1. Descubrimiento y Alcance (Discovery)', discovery),
      block('2. Modelo Físico de Base de Datos (DataModel)', dataModel),
      block('3. Especificación de API REST (ApiSpec)', apiSpec),
      block('4. Diseño de Experiencia de Usuario y Frontend (UxSpec)', uxSpec),
      block('5. Decisión de Arquitectura Base (Architecture)', architecture),
      renderFeedback(input.feedback),
      'Genera el objeto JSON con la lista de los dos documentos generados ("especificacion-producto" y "arquitectura"). Recuerda que "especificacion-producto.md" DEBE incluir una sección/párrafo explícito con la estrategia de testing (unitarias, integración/API, E2E, casos borde).',
    ].join('\n');
  },

  postcheck(output: GeneratedDocuments, input) {
    const problemas: string[] = [];

    if (output.documents.length !== 2) {
      problemas.push(`Se esperaban exactamente 2 documentos, pero se recibieron ${output.documents.length}.`);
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
          if (!docSpec.markdown.includes(entity.tableName) && !docSpec.markdown.includes(entity.name)) {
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

    return problemas;
  },
};
