import { A4Input, A4_UxDesigner, type UxSpec } from '@idealize/schemas';
import { A4_PREFIX } from '../prompts/a4-uxdesigner.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import {
  block,
  danglingRefs,
  renderSourceNotes,
  requireSection,
  type Specialist,
} from '../specialist.js';

export const a4UxDesigner: Specialist<typeof A4Input, typeof A4_UxDesigner.output> = {
  contract: A4_UxDesigner,
  stages: A4_UxDesigner.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A4_PREFIX}`,

  buildInput(state, feedback) {
    return A4Input.parse({
      discovery: requireSection(state, 'discovery', 'A4_UXDESIGNER'),
      dataModel: requireSection(state, 'dataModel', 'A4_UXDESIGNER'),
      apiSpec: requireSection(state, 'apiSpec', 'A4_UXDESIGNER'),
      sourceNotes: state.meta.sourceBrief?.visualStyle ?? [],
      feedback,
    });
  },

  renderUserContent(input) {
    return [
      '# Contexto aprobado',
      '',
      'Todo esto fue revisado y aprobado por una persona. Es vinculante.',
      '',
      block('Alcance del MVP y recorrido principal', input.discovery.mvpScope),
      block('Personas y sus roles', input.discovery.targetUsers),
      block('Entidades disponibles', {
        entities: input.dataModel.entities.map((e) => ({
          id: e.id,
          name: e.name,
          description: e.description,
        })),
      }),
      block('Endpoints disponibles', {
        basePath: input.apiSpec.basePath,
        endpoints: input.apiSpec.endpoints.map((e) => ({
          id: e.id,
          method: e.method,
          path: e.path,
          summary: e.summary,
          allowedRoles: e.allowedRoles,
        })),
      }),
      renderSourceNotes('Referencias de estilo visual del equipo', input.sourceNotes),
      renderFeedback(input.feedback),
      'Produce el objeto JSON con el inventario de pantallas, sus wireframes de baja fidelidad, la visibilidad por rol y el mapa de navegación.',
    ].join('\n');
  },

  postcheck(output: UxSpec, input) {
    const problemas: string[] = [];
    const screenIds = new Set(output.screens.map((s) => s.id));
    const endpointIds = new Set(input.apiSpec.endpoints.map((e) => e.id));
    const entityIds = new Set(input.dataModel.entities.map((e) => e.id));
    const roles = new Set(input.discovery.targetUsers.personas.map((p) => p.role));

    if (!screenIds.has(output.entryScreenId)) {
      problemas.push(`entryScreenId "${output.entryScreenId}" no corresponde a ninguna pantalla.`);
    }

    for (const screen of output.screens) {
      const colgantesEndpoint = danglingRefs(screen.consumesEndpointIds, endpointIds);
      if (colgantesEndpoint.length > 0) {
        problemas.push(
          `La pantalla "${screen.id}" consume endpoints que la API no declara: ${colgantesEndpoint.join(', ')}.`,
        );
      }

      const colgantesEntidad = danglingRefs(screen.showsEntityIds, entityIds);
      if (colgantesEntidad.length > 0) {
        problemas.push(
          `La pantalla "${screen.id}" muestra entidades que el modelo de datos no declara: ${colgantesEntidad.join(', ')}.`,
        );
      }

      const colgantesRol = danglingRefs(screen.visibleToRoles, roles);
      if (colgantesRol.length > 0) {
        problemas.push(
          `La pantalla "${screen.id}" es visible para roles que ninguna persona declara: ${colgantesRol.join(', ')}.`,
        );
      }

      const blockIds = new Set(screen.blocks.map((b) => b.id));
      for (const bloque of screen.blocks) {
        const colgantesHijo = danglingRefs(bloque.children, blockIds);
        if (colgantesHijo.length > 0) {
          problemas.push(
            `El bloque "${screen.id}.${bloque.id}" anida bloques inexistentes: ${colgantesHijo.join(', ')}.`,
          );
        }
      }
    }

    for (const edge of output.navigation) {
      for (const [extremo, id] of [
        ['origen', edge.fromScreenId],
        ['destino', edge.toScreenId],
      ] as const) {
        if (!screenIds.has(id)) {
          problemas.push(
            `Una arista de navegación cita como ${extremo} la pantalla "${id}", que no existe.`,
          );
        }
      }
    }

    // Toda pantalla debe ser alcanzable desde la de entrada.
    const alcanzables = new Set([output.entryScreenId]);
    let creció = true;
    while (creció) {
      creció = false;
      for (const edge of output.navigation) {
        if (alcanzables.has(edge.fromScreenId) && !alcanzables.has(edge.toScreenId)) {
          alcanzables.add(edge.toScreenId);
          creció = true;
        }
      }
    }
    for (const screen of output.screens) {
      if (!alcanzables.has(screen.id)) {
        problemas.push(
          `La pantalla "${screen.id}" no es alcanzable desde "${output.entryScreenId}": falta una arista de navegación o sobra la pantalla.`,
        );
      }
    }

    return problemas;
  },
};
