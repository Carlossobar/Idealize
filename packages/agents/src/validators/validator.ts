import type { z } from 'zod';
import type {
  AgentContract,
  ConsistencyFinding,
  OpenQuestion,
  ProjectState,
  StageId,
  ValidationVerdict,
} from '@idealize/schemas';
import { block } from '../specialist.js';
import type { ProjectGraph } from './rules.js';

/**
 * Un validador: cómo arma su entrada desde el estado y el candidato, y cómo la
 * serializa al prompt. Es el gemelo de `Specialist` para V1 y V2, que no
 * producen contenido sino veredictos.
 */
export interface Validator<TInput extends z.ZodType> {
  readonly contract: AgentContract<TInput, z.ZodType<ValidationVerdict>>;
  /** System prompt completo. Estable byte a byte: es lo que se cachea. */
  readonly stablePrefix: string;
  buildInput(args: {
    stage: StageId;
    state: ProjectState;
    candidate: unknown;
    deterministicFindings: ConsistencyFinding[];
  }): z.infer<TInput>;
  renderUserContent(input: z.infer<TInput>): string;
}

/**
 * Resumen del proyecto para el prompt de un validador.
 *
 * El estado completo son decenas de miles de tokens y casi todo es irrelevante
 * para decidir si dos etapas se contradicen: los validadores necesitan la forma
 * del grafo (qué existe, cómo se llama, qué cita a qué), no cada descripción de
 * cada atributo. Recortar acá es lo que permite que V1 corra en Haiku.
 */
export function projectDigest(graph: ProjectGraph): string {
  const partes: string[] = [];

  if (graph.discovery) {
    partes.push(
      block('Problema y métricas de éxito', {
        statement: graph.discovery.problem.statement,
        successMetrics: graph.discovery.problem.successMetrics,
        outOfScope: graph.discovery.problem.outOfScope,
      }),
      block('Personas y roles', {
        personas: graph.discovery.targetUsers.personas.map((persona) => ({
          id: persona.id,
          role: persona.role,
          goals: persona.goals,
        })),
        primaryPersonaId: graph.discovery.targetUsers.primaryPersonaId,
      }),
      block('Alcance del MVP', graph.discovery.mvpScope),
      block('Requisitos', {
        requirements: graph.discovery.requirements.map((requisito) => ({
          id: requisito.id,
          kind: requisito.kind,
          priority: requisito.priority,
          statement: requisito.statement,
        })),
      }),
      block('Reglas de negocio y casos borde', {
        businessRules: graph.discovery.businessRules,
        edgeCases: graph.discovery.edgeCases,
      }),
    );
  }

  if (graph.dataModel) {
    partes.push(
      block('Modelo de datos', {
        entities: graph.dataModel.entities.map((entidad) => ({
          id: entidad.id,
          tableName: entidad.tableName,
          description: entidad.description,
          attributes: entidad.attributes.map((atributo) => ({
            id: atributo.id,
            name: atributo.name,
            type: atributo.type,
            nullable: atributo.nullable,
          })),
        })),
        relationships: graph.dataModel.relationships,
      }),
    );
  }

  if (graph.apiSpec) {
    partes.push(
      block('API', {
        endpoints: graph.apiSpec.endpoints.map((endpoint) => ({
          id: endpoint.id,
          method: endpoint.method,
          path: endpoint.path,
          summary: endpoint.summary,
          touchesEntityIds: endpoint.touchesEntityIds,
          allowedRoles: endpoint.allowedRoles,
          authorizationRule: endpoint.authorizationRule,
          statuses: endpoint.responses.map((respuesta) => respuesta.status),
        })),
      }),
    );
  }

  if (graph.uxSpec) {
    partes.push(
      block('Pantallas', {
        screens: graph.uxSpec.screens.map((pantalla) => ({
          id: pantalla.id,
          route: pantalla.route,
          purpose: pantalla.purpose,
          visibleToRoles: pantalla.visibleToRoles,
          consumesEndpointIds: pantalla.consumesEndpointIds,
          showsEntityIds: pantalla.showsEntityIds,
        })),
        navigation: graph.uxSpec.navigation,
        entryScreenId: graph.uxSpec.entryScreenId,
      }),
    );
  }

  return partes.join('\n');
}

/** Preguntas que la persona ya respondió: son decisiones tomadas, no huecos. */
export function answeredQuestions(state: ProjectState): OpenQuestion[] {
  return state.openQuestions.filter((question) => question.answer !== null);
}
