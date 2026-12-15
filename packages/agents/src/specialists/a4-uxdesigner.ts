import { A4Input, A4_UxDesigner, contrastChecks, type UxSpec } from '@idealize/schemas';
import type { z } from 'zod';

type Entrada = z.infer<typeof A4Input>;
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
      ...(state.meta.sourceBrief ? { visualTokens: state.meta.sourceBrief.visualTokens } : {}),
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
      tieneTokens(input)
        ? block('Tokens de las fuentes de inspiración (visualTokens)', input.visualTokens)
        : '## Tokens de las fuentes de inspiración\n\nEl equipo no cargó fuentes con colores ni tipografías: decide el sistema visual desde el producto y sus usuarios. `inspiration` queda vacío y ningún color lleva `fromSource`.\n',
      renderFeedback(input.feedback),
      'Produce el objeto JSON con el sistema visual, el inventario de pantallas con su contenido de alta fidelidad, la visibilidad por rol y el mapa de navegación.',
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

    problemas.push(...revisarSistemaVisual(output, input));

    const aristas = new Set(output.navigation.map((e) => `${e.fromScreenId}>${e.toScreenId}`));
    for (const screen of output.screens) {
      for (const bloque of screen.blocks) {
        const lugar = `"${screen.id}.${bloque.id}"`;
        if (bloque.navigatesTo !== null) {
          if (!screenIds.has(bloque.navigatesTo)) {
            problemas.push(`El bloque ${lugar} lleva a la pantalla "${bloque.navigatesTo}", que no existe.`);
          } else if (!aristas.has(`${screen.id}>${bloque.navigatesTo}`)) {
            problemas.push(
              `El bloque ${lugar} lleva a "${bloque.navigatesTo}", pero falta esa arista en navigation.`,
            );
          }
        }
        const disparejas = bloque.rows.filter((fila) => fila.length !== bloque.columns.length);
        if (disparejas.length > 0) {
          problemas.push(
            `La tabla ${lugar} tiene filas con un número de celdas distinto de sus ${bloque.columns.length} columnas.`,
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

const tieneTokens = (input: Entrada) =>
  input.visualTokens.colors.length > 0 ||
  input.visualTokens.fonts.length > 0 ||
  input.visualTokens.shape !== null ||
  input.visualTokens.density !== null;

/**
 * Lo que el modelo no puede garantizar del sistema visual: que exista, que
 * cumpla el contraste AA y que lo que dice tomar de una fuente esté de verdad
 * en esa fuente.
 */
function revisarSistemaVisual(output: UxSpec, input: Entrada): string[] {
  const sistema = output.visualSystem;
  if (sistema === null) return ['Falta visualSystem: cada proyecto necesita su sistema visual.'];
  const problemas: string[] = [];

  if (sistema.concept.trim() === '') {
    problemas.push('Falta concept: escribe en una frase la idea que guía el diseño, desde el rubro y sus usuarios.');
  }
  const sinPatron = output.screens.filter((s) => s.pattern === null).map((s) => s.id);
  if (sinPatron.length > 0) {
    problemas.push(`Estas pantallas no eligen su pattern: ${sinPatron.join(', ')}.`);
  }
  for (const screen of output.screens) {
    for (const b of screen.blocks) {
      if (b.kind === 'fichas' && b.cards.length === 0) {
        problemas.push(`El bloque "${screen.id}.${b.id}" es de fichas pero no trae cards.`);
      }
      if (b.kind === 'metricas' && b.metrics.length === 0) {
        problemas.push(`El bloque "${screen.id}.${b.id}" es de métricas pero no trae metrics.`);
      }
    }
  }

  for (const c of contrastChecks(sistema)) {
    if (!c.ok) {
      problemas.push(
        `Contraste insuficiente en "${c.pair}": ${c.ratio.toFixed(2)}:1, y AA pide 4,5:1. Ajusta los colores de ese par.`,
      );
    }
  }

  const deFuente = new Map<number, Set<string>>();
  for (const color of input.visualTokens.colors)
    for (const n of color.sources) deFuente.set(n, (deFuente.get(n) ?? new Set()).add(color.hex));
  for (const [clave, color] of Object.entries(sistema.palette)) {
    if (color.fromSource === null) continue;
    if (!deFuente.get(color.fromSource)?.has(color.hex)) {
      problemas.push(
        `El color ${clave} (${color.hex}) dice venir de la fuente [${color.fromSource}], pero esa fuente no tiene ese color. Usa el hex exacto del token o deja fromSource en null.`,
      );
    }
  }

  const citables = new Set([
    ...input.visualTokens.colors.flatMap((c) => c.sources),
    ...input.visualTokens.fonts.flatMap((f) => f.sources),
    ...(input.visualTokens.shape?.sources ?? []),
    ...(input.visualTokens.density?.sources ?? []),
    ...input.sourceNotes.flatMap((n) => n.sources),
  ]);
  const citadas = [
    ...sistema.inspiration.map((i) => i.source),
    ...sistema.rationale.flatMap((r) => r.sources),
  ];
  const inventadas = [...new Set(citadas.filter((n) => !citables.has(n)))];
  if (inventadas.length > 0) {
    problemas.push(
      `El sistema visual cita fuentes que no aportaron nada visual: ${inventadas.map((n) => `[${n}]`).join(', ')}.`,
    );
  }
  return problemas;
}
