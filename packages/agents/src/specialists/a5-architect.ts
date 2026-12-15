import {
  A5Input,
  A5_Architect,
  ArchitectureCriterion,
  DEFAULT_ARCHITECTURE_CATALOG,
  type ArchitectureDecision,
} from '@idealize/schemas';
import { A5_PREFIX } from '../prompts/a5-architect.js';
import { SHARED_PREFIX, renderFeedback } from '../prompts/shared.js';
import { block, renderSourceNotes, requireSection, type Specialist } from '../specialist.js';

export const a5Architect: Specialist<typeof A5Input, typeof A5_Architect.output> = {
  contract: A5_Architect,
  stages: A5_Architect.stages,
  stablePrefix: `${SHARED_PREFIX}\n\n${A5_PREFIX}`,

  buildInput(state, feedback) {
    return A5Input.parse({
      discovery: requireSection(state, 'discovery', 'A5_ARCHITECT'),
      dataModel: requireSection(state, 'dataModel', 'A5_ARCHITECT'),
      apiSpec: requireSection(state, 'apiSpec', 'A5_ARCHITECT'),
      uxSpec: requireSection(state, 'uxSpec', 'A5_ARCHITECT'),
      catalog: [...DEFAULT_ARCHITECTURE_CATALOG],
      sourceNotes: state.meta.sourceBrief?.architecture ?? [],
      feedback,
    });
  },

  renderUserContent(input) {
    return [
      '# Contexto aprobado del producto',
      '',
      'Todo este contenido fue revisado y aprobado por una persona. Es vinculante.',
      '',
      block('Problema y alcance del MVP', {
        problem: input.discovery.problem,
        mvpScope: input.discovery.mvpScope,
      }),
      block('Personas y roles', input.discovery.targetUsers),
      block('Requisitos y reglas de negocio', {
        requirements: input.discovery.requirements,
        businessRules: input.discovery.businessRules,
      }),
      block('Modelo físico de base de datos', {
        entities: input.dataModel.entities.map((e) => ({
          id: e.id,
          tableName: e.tableName,
          attributeCount: e.attributes.length,
          primaryKey: e.primaryKey,
        })),
        relationships: input.dataModel.relationships,
      }),
      block('Especificación de API', {
        basePath: input.apiSpec.basePath,
        endpoints: input.apiSpec.endpoints.map((e) => ({
          id: e.id,
          method: e.method,
          path: e.path,
          summary: e.summary,
          allowedRoles: e.allowedRoles,
        })),
      }),
      block('Diseño UX', {
        entryScreenId: input.uxSpec.entryScreenId,
        screenCount: input.uxSpec.screens.length,
        navigationEdges: input.uxSpec.navigation.length,
      }),
      block('Catálogo de arquitecturas base disponibles', input.catalog),
      renderSourceNotes('Restricciones y referencias de arquitectura del equipo', input.sourceNotes),
      renderFeedback(input.feedback),
      'Produce el objeto JSON con la decisión de arquitectura: arquitectura seleccionada, versión del catálogo, justificación (explicando el match en ambos ejes: topología y modelo de despliegue), la frase simple (summary), una nota por criterio (needs), puntuación en los 6 criterios, alternativas descartadas, componentes de despliegue con su zona, por qué esa tecnología y dónde corre, y los flujos entre ellos.',
    ].join('\n');
  },

  postcheck(output: ArchitectureDecision, input) {
    const problemas: string[] = [];
    const catalogMap = new Map(input.catalog.map((entry) => [entry.id, entry]));

    const selectedEntry = catalogMap.get(output.selectedId);
    if (!selectedEntry) {
      problemas.push(
        `La arquitectura seleccionada "${output.selectedId}" no existe en el catálogo de arquitecturas provisto.`,
      );
    } else if (output.catalogVersion !== selectedEntry.version) {
      problemas.push(
        `La versión del catálogo indicada (${output.catalogVersion}) no coincide con la versión (${selectedEntry.version}) de la entrada "${output.selectedId}".`,
      );
    }

    // Comprobación de criterios puntuados (deben estar los 6 criterios)
    const expectedCriteria = ArchitectureCriterion.options;
    for (const criterion of expectedCriteria) {
      const score = output.projectScores[criterion];
      if (score === undefined || score < 1 || score > 5) {
        problemas.push(`El criterio "${criterion}" no tiene una puntuación válida (1-5) asignada.`);
      }
    }

    // Comprobación de alternativas descartadas
    const rejectedIds = new Set<string>();
    for (const rejected of output.rejected) {
      if (rejected.id === output.selectedId) {
        problemas.push(
          `La arquitectura seleccionada "${output.selectedId}" no puede figurar en la lista de alternativas descartadas.`,
        );
      }
      if (!catalogMap.has(rejected.id)) {
        problemas.push(
          `La alternativa descartada "${rejected.id}" no existe en el catálogo de arquitecturas.`,
        );
      }
      if (rejectedIds.has(rejected.id)) {
        problemas.push(
          `La alternativa descartada "${rejected.id}" está duplicada en la lista de rechazos.`,
        );
      }
      rejectedIds.add(rejected.id);
    }

    // Comprobación de match en ambos ejes en la justificación (topología y modelo de despliegue)
    const rationaleLower = output.rationale.toLowerCase();
    const mentionsTopology =
      rationaleLower.includes('topolog') ||
      rationaleLower.includes('monolit') ||
      rationaleLower.includes('desacoplad') ||
      rationaleLower.includes('distribuid');

    const mentionsDeployment =
      rationaleLower.includes('despliegue') ||
      rationaleLower.includes('servidor') ||
      rationaleLower.includes('proveedor') ||
      rationaleLower.includes('serverless') ||
      rationaleLower.includes('contenedor') ||
      rationaleLower.includes('docker');

    if (!mentionsTopology || !mentionsDeployment) {
      problemas.push(
        'La justificación (rationale) debe explicar explícitamente el match en ambos ejes: topología de la aplicación y modelo de despliegue.',
      );
    }

    // Comprobación de componentes
    const componentIds = new Set<string>();
    for (const comp of output.components) {
      if (componentIds.has(comp.id)) {
        problemas.push(`El componente de despliegue "${comp.id}" está declarado más de una vez.`);
      }
      componentIds.add(comp.id);
    }

    // Los flujos solo pueden unir componentes declarados: una arista colgante
    // deja al diagrama con una flecha que no llega a ninguna caja.
    for (const flujo of output.connections) {
      for (const extremo of [flujo.from, flujo.to]) {
        if (!componentIds.has(extremo)) {
          problemas.push(
            `El flujo "${flujo.from} → ${flujo.to}" cita el componente "${extremo}", que no está declarado.`,
          );
        }
      }
      if (flujo.from === flujo.to) {
        problemas.push(`El flujo "${flujo.from} → ${flujo.to}" une un componente consigo mismo.`);
      }
    }

    // Lo que lee quien no es técnico: la frase simple y una nota por criterio.
    if (output.summary.trim() === '') {
      problemas.push('Falta la arquitectura en una frase simple (summary), para quien no es técnico.');
    }
    const conNota = new Set<string>();
    for (const n of output.needs) {
      if (conNota.has(n.criterion)) problemas.push(`El criterio "${n.criterion}" tiene más de una nota en needs.`);
      conNota.add(n.criterion);
    }
    const sinNota = expectedCriteria.filter((c) => !conNota.has(c));
    if (sinNota.length > 0) {
      problemas.push(`Faltan notas en palabras (needs) para: ${sinNota.join(', ')}.`);
    }
    for (const comp of output.components) {
      if (comp.zone === 'externo') continue;
      if (comp.why.trim() === '' || comp.runsOn.trim() === '') {
        problemas.push(
          `El componente "${comp.id}" necesita por qué esa tecnología (why) y dónde corre (runsOn).`,
        );
      }
    }
    // Una caja sin flujos no explica nada en el diagrama.
    if (output.connections.length > 0) {
      const enFlujo = new Set(output.connections.flatMap((k) => [k.from, k.to]));
      for (const comp of output.components) {
        if (!enFlujo.has(comp.id)) {
          problemas.push(`El componente "${comp.id}" no participa en ningún flujo (connections).`);
        }
      }
    }

    return problemas;
  },
};
