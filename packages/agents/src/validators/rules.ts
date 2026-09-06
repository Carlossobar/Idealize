import {
  ApiSpec,
  DataModel,
  DiscoveryOutput,
  UxSpec,
  type ConsistencyFinding,
  type ProjectState,
  type StageId,
  type StateRef,
} from '@idealize/schemas';

/**
 * Las cuatro secciones que las reglas recorren, con la etapa en curso ya
 * sustituida por el candidato que todavía no se aprobó.
 *
 * Una sección en `null` significa "esa etapa aún no llegó": las reglas que la
 * necesitan no se ejecutan, en vez de reportar todo como colgante. Validar la
 * etapa 5 no puede exigir que la 6 exista.
 */
export interface ProjectGraph {
  discovery: DiscoveryOutput | null;
  dataModel: DataModel | null;
  apiSpec: ApiSpec | null;
  uxSpec: UxSpec | null;
}

/** Sección del grafo que produce cada etapa. `null` para las que no aportan una. */
const SECTION_FOR_STAGE: Record<StageId, keyof ProjectGraph | null> = {
  'problem-definition': 'discovery',
  'target-users': 'discovery',
  'mvp-scope': 'discovery',
  'data-model': 'dataModel',
  'api-design': 'apiSpec',
  'frontend-design': 'uxSpec',
  architecture: null,
  'final-review': null,
};

const SCHEMA_FOR_SECTION = {
  discovery: DiscoveryOutput,
  dataModel: DataModel,
  apiSpec: ApiSpec,
  uxSpec: UxSpec,
} as const;

/**
 * Arma el grafo desde el estado aprobado y superpone el candidato en la
 * sección de la etapa en curso. Si el candidato no valida contra su schema, se
 * ignora: el veredicto de esquema ya lo rechazó antes de llegar hasta acá.
 */
export function projectGraph(
  stage: StageId,
  state: ProjectState,
  candidate: unknown,
): ProjectGraph {
  const graph: ProjectGraph = {
    discovery: state.discovery?.value ?? null,
    dataModel: state.dataModel?.value ?? null,
    apiSpec: state.apiSpec?.value ?? null,
    uxSpec: state.uxSpec?.value ?? null,
  };

  const section = SECTION_FOR_STAGE[stage];
  if (section === null || candidate === undefined || candidate === null) return graph;

  const parsed = SCHEMA_FOR_SECTION[section].safeParse(candidate);
  if (!parsed.success) return graph;

  return { ...graph, [section]: parsed.data };
}

/** Hallazgo tal como lo emite una regla, antes de recibir su id. */
export interface RuleFinding {
  message: string;
  refs: StateRef[];
  suggestedFix: string | null;
}

/**
 * Una invariante entre etapas comprobable sin leer prosa.
 *
 * Cada regla vive o muere por su `code`: es lo que el especialista recibe en la
 * realimentación del reintento, así que tiene que ser estable aunque el mensaje
 * cambie.
 */
export interface Rule {
  code: string;
  severity: ConsistencyFinding['severity'];
  /** Qué contradicción atrapa. Se documenta acá y no en el prompt de V1. */
  description: string;
  run(graph: ProjectGraph): RuleFinding[];
}

function ref(kind: StateRef['kind'], id: string): StateRef {
  return { kind, id };
}

/** Ids citados que el conjunto de existentes no contiene. */
function faltantes(citados: readonly string[], existentes: Set<string>): string[] {
  return citados.filter((id) => !existentes.has(id));
}

const rolesDe = (graph: ProjectGraph): Set<string> =>
  new Set(graph.discovery?.targetUsers.personas.map((persona) => persona.role) ?? []);

const entidadesDe = (graph: ProjectGraph): Set<string> =>
  new Set(graph.dataModel?.entities.map((entidad) => entidad.id) ?? []);

const endpointsDe = (graph: ProjectGraph): Set<string> =>
  new Set(graph.apiSpec?.endpoints.map((endpoint) => endpoint.id) ?? []);

/**
 * El cuerpo determinista de V1.
 *
 * Son las contradicciones que se ven recorriendo referencias, sin interpretar
 * significado: un endpoint que toca una tabla que nadie declaró, una pantalla
 * que consume un endpoint inexistente, un rol que la interfaz muestra y la API
 * no autoriza. El residuo semántico —que el modelo de datos no sirva para el
 * recorrido, que dos requisitos se contradigan en prosa— es lo único que le
 * queda al LLM.
 */
export const DETERMINISTIC_RULES: readonly Rule[] = [
  {
    code: 'ENDPOINT_SIN_ENTIDAD',
    severity: 'error',
    description: 'Todo endpoint toca entidades declaradas en el modelo de datos.',
    run(graph) {
      if (!graph.apiSpec || !graph.dataModel) return [];
      const entidades = entidadesDe(graph);
      return graph.apiSpec.endpoints.flatMap((endpoint) => {
        const colgantes = faltantes(endpoint.touchesEntityIds, entidades);
        if (colgantes.length === 0) return [];
        return [
          {
            message: `El endpoint "${endpoint.id}" (${endpoint.method} ${endpoint.path}) toca entidades que el modelo de datos no declara: ${colgantes.join(', ')}.`,
            refs: [ref('endpoint', endpoint.id), ...colgantes.map((id) => ref('entity', id))],
            suggestedFix:
              'Cita el id exacto de una entidad aprobada, o quita el endpoint si opera sobre datos que el modelo no contempla.',
          },
        ];
      });
    },
  },
  {
    code: 'ENDPOINT_SIN_ROL',
    severity: 'error',
    description: 'Todo rol autorizado por un endpoint corresponde a una persona declarada.',
    run(graph) {
      if (!graph.apiSpec || !graph.discovery) return [];
      const roles = rolesDe(graph);
      return graph.apiSpec.endpoints.flatMap((endpoint) => {
        const colgantes = faltantes(endpoint.allowedRoles, roles);
        if (colgantes.length === 0) return [];
        return [
          {
            message: `El endpoint "${endpoint.id}" autoriza roles que ninguna persona objetivo declara: ${colgantes.join(', ')}.`,
            refs: [ref('endpoint', endpoint.id)],
            suggestedFix: 'Usa el campo `role` de una persona de A1, o agrega la persona que falta.',
          },
        ];
      });
    },
  },
  {
    code: 'ENDPOINT_SIN_AUTORIZACION',
    severity: 'error',
    description: 'Un endpoint que restringe roles declara qué debe verificar el backend.',
    run(graph) {
      if (!graph.apiSpec) return [];
      return graph.apiSpec.endpoints
        .filter(
          (endpoint) => endpoint.allowedRoles.length > 0 && endpoint.authorizationRule === null,
        )
        .map((endpoint) => ({
          message: `El endpoint "${endpoint.id}" restringe roles pero no declara regla de autorización: tener sesión no es autorización.`,
          refs: [ref('endpoint', endpoint.id)],
          suggestedFix:
            'Escribe qué relación debe existir entre el usuario y ese recurso concreto, p. ej. "el usuario debe ser miembro del proyecto dueño del recurso".',
        }));
    },
  },
  {
    code: 'PANTALLA_SIN_ENDPOINT',
    severity: 'error',
    description: 'Toda pantalla consume endpoints declarados en la API.',
    run(graph) {
      if (!graph.uxSpec || !graph.apiSpec) return [];
      const endpoints = endpointsDe(graph);
      return graph.uxSpec.screens.flatMap((screen) => {
        const colgantes = faltantes(screen.consumesEndpointIds, endpoints);
        if (colgantes.length === 0) return [];
        return [
          {
            message: `La pantalla "${screen.id}" consume endpoints que la API no declara: ${colgantes.join(', ')}.`,
            refs: [ref('screen', screen.id), ...colgantes.map((id) => ref('endpoint', id))],
            suggestedFix:
              'Cita el id exacto de un endpoint aprobado. Si la pantalla necesita datos que ningún endpoint expone, eso es un hueco de la API, no de la pantalla.',
          },
        ];
      });
    },
  },
  {
    code: 'PANTALLA_SIN_ENTIDAD',
    severity: 'error',
    description: 'Toda pantalla muestra entidades declaradas en el modelo de datos.',
    run(graph) {
      if (!graph.uxSpec || !graph.dataModel) return [];
      const entidades = entidadesDe(graph);
      return graph.uxSpec.screens.flatMap((screen) => {
        const colgantes = faltantes(screen.showsEntityIds, entidades);
        if (colgantes.length === 0) return [];
        return [
          {
            message: `La pantalla "${screen.id}" muestra entidades que el modelo de datos no declara: ${colgantes.join(', ')}.`,
            refs: [ref('screen', screen.id), ...colgantes.map((id) => ref('entity', id))],
            suggestedFix: 'Cita el id exacto de una entidad aprobada.',
          },
        ];
      });
    },
  },
  {
    code: 'PANTALLA_SIN_ROL',
    severity: 'error',
    description: 'Todo rol que ve una pantalla corresponde a una persona declarada.',
    run(graph) {
      if (!graph.uxSpec || !graph.discovery) return [];
      const roles = rolesDe(graph);
      return graph.uxSpec.screens.flatMap((screen) => {
        const colgantes = faltantes(screen.visibleToRoles, roles);
        if (colgantes.length === 0) return [];
        return [
          {
            message: `La pantalla "${screen.id}" es visible para roles que ninguna persona objetivo declara: ${colgantes.join(', ')}.`,
            refs: [ref('screen', screen.id)],
            suggestedFix: 'Usa el campo `role` de una persona de A1.',
          },
        ];
      });
    },
  },
  {
    code: 'ROL_VE_LO_QUE_NO_PUEDE_PEDIR',
    severity: 'error',
    description:
      'Un rol que ve una pantalla puede llamar a los endpoints que esa pantalla consume.',
    run(graph) {
      if (!graph.uxSpec || !graph.apiSpec) return [];
      const porId = new Map(graph.apiSpec.endpoints.map((endpoint) => [endpoint.id, endpoint]));

      return graph.uxSpec.screens.flatMap((screen) =>
        screen.visibleToRoles.flatMap((role) => {
          const negados = screen.consumesEndpointIds
            .map((id) => porId.get(id))
            .filter((endpoint) => endpoint !== undefined)
            // Un endpoint sin roles es público y explícito: no niega a nadie.
            .filter(
              (endpoint) =>
                endpoint.allowedRoles.length > 0 && !endpoint.allowedRoles.includes(role),
            );

          if (negados.length === 0) return [];
          return [
            {
              message: `La pantalla "${screen.id}" es visible para el rol "${role}", pero los endpoints que consume no lo autorizan: ${negados.map((e) => e.id).join(', ')}. La interfaz promete algo que el backend va a rechazar.`,
              refs: [ref('screen', screen.id), ...negados.map((e) => ref('endpoint', e.id))],
              suggestedFix: `Quita "${role}" de la visibilidad de la pantalla, o autoriza el rol en los endpoints si el acceso es legítimo.`,
            },
          ];
        }),
      );
    },
  },
  {
    code: 'NAVEGACION_SIN_PANTALLA',
    severity: 'error',
    description: 'Toda arista de navegación conecta pantallas que existen.',
    run(graph) {
      if (!graph.uxSpec) return [];
      const pantallas = new Set(graph.uxSpec.screens.map((screen) => screen.id));
      const hallazgos: RuleFinding[] = [];

      for (const edge of graph.uxSpec.navigation) {
        const colgantes = faltantes([edge.fromScreenId, edge.toScreenId], pantallas);
        if (colgantes.length > 0) {
          hallazgos.push({
            message: `La navegación "${edge.fromScreenId} → ${edge.toScreenId}" cita pantallas inexistentes: ${colgantes.join(', ')}.`,
            refs: colgantes.map((id) => ref('screen', id)),
            suggestedFix: 'Corrige el id, o agrega la pantalla que falta.',
          });
        }
      }

      if (!pantallas.has(graph.uxSpec.entryScreenId)) {
        hallazgos.push({
          message: `La pantalla de entrada "${graph.uxSpec.entryScreenId}" no existe.`,
          refs: [ref('screen', graph.uxSpec.entryScreenId)],
          suggestedFix: 'Apunta `entryScreenId` a una pantalla declarada.',
        });
      }

      return hallazgos;
    },
  },
  {
    code: 'RELACION_SIN_ENTIDAD',
    severity: 'error',
    description: 'Toda relación conecta entidades declaradas, con una FK que existe.',
    run(graph) {
      if (!graph.dataModel) return [];
      const entidades = entidadesDe(graph);
      const atributosPorEntidad = new Map(
        graph.dataModel.entities.map((entidad) => [
          entidad.id,
          new Set(entidad.attributes.map((atributo) => atributo.id)),
        ]),
      );

      return graph.dataModel.relationships.flatMap((relacion) => {
        const colgantes = faltantes([relacion.fromEntityId, relacion.toEntityId], entidades);
        if (colgantes.length > 0) {
          return [
            {
              message: `La relación "${relacion.id}" conecta entidades inexistentes: ${colgantes.join(', ')}.`,
              refs: colgantes.map((id) => ref('entity', id)),
              suggestedFix: 'Corrige el id, o declara la entidad que falta.',
            },
          ];
        }

        const fk = relacion.foreignKeyAttributeId;
        if (fk === null) return [];
        const atributos = atributosPorEntidad.get(relacion.fromEntityId);
        if (atributos?.has(fk)) return [];

        return [
          {
            message: `La relación "${relacion.id}" usa la clave foránea "${fk}", que la entidad "${relacion.fromEntityId}" no declara como atributo.`,
            refs: [ref('entity', relacion.fromEntityId), ref('attribute', fk)],
            suggestedFix: 'Agrega el atributo a la entidad origen, o apunta a uno existente.',
          },
        ];
      });
    },
  },
  {
    code: 'REGLA_CITA_INEXISTENTE',
    severity: 'error',
    description: 'Toda regla de negocio cita artefactos que existen en el estado.',
    run(graph) {
      if (!graph.discovery) return [];
      const porTipo: Partial<Record<StateRef['kind'], Set<string>>> = {
        requirement: new Set(graph.discovery.requirements.map((r) => r.id)),
        'edge-case': new Set(graph.discovery.edgeCases.map((c) => c.id)),
        entity: entidadesDe(graph),
        endpoint: endpointsDe(graph),
        screen: new Set(graph.uxSpec?.screens.map((s) => s.id) ?? []),
      };

      return graph.discovery.businessRules.flatMap((regla) =>
        regla.relatedRefs.flatMap((referencia) => {
          const conocidos = porTipo[referencia.kind];
          // Una sección que todavía no existe no convierte la cita en colgante.
          if (conocidos === undefined || conocidos.size === 0) return [];
          if (conocidos.has(referencia.id)) return [];
          return [
            {
              message: `La regla de negocio "${regla.id}" cita ${referencia.kind} "${referencia.id}", que no existe.`,
              refs: [ref('business-rule', regla.id), referencia],
              suggestedFix: 'Corrige la cita o elimina la referencia colgante.',
            },
          ];
        }),
      );
    },
  },
  {
    code: 'ENTIDAD_SIN_ENDPOINT',
    severity: 'warning',
    description: 'Toda entidad del modelo es alcanzable por al menos un endpoint.',
    run(graph) {
      if (!graph.dataModel || !graph.apiSpec) return [];
      const tocadas = new Set(graph.apiSpec.endpoints.flatMap((e) => e.touchesEntityIds));
      return graph.dataModel.entities
        .filter((entidad) => !tocadas.has(entidad.id))
        .map((entidad) => ({
          message: `Ningún endpoint toca la entidad "${entidad.id}": o le falta API, o sobra en el modelo.`,
          refs: [ref('entity', entidad.id)],
          suggestedFix:
            'Agrega los endpoints que la usan, o quítala del modelo si el MVP no la necesita.',
        }));
    },
  },
  {
    code: 'ENDPOINT_SIN_PANTALLA',
    severity: 'warning',
    description: 'Todo endpoint es consumido por alguna pantalla.',
    run(graph) {
      if (!graph.apiSpec || !graph.uxSpec) return [];
      const consumidos = new Set(graph.uxSpec.screens.flatMap((s) => s.consumesEndpointIds));
      return graph.apiSpec.endpoints
        .filter((endpoint) => !consumidos.has(endpoint.id))
        .map((endpoint) => ({
          message: `Ninguna pantalla consume el endpoint "${endpoint.id}": o falta la pantalla, o el endpoint no hace falta en el MVP.`,
          refs: [ref('endpoint', endpoint.id)],
          suggestedFix:
            'Conecta el endpoint desde la pantalla que lo necesita, o difiérelo fuera del MVP.',
        }));
    },
  },
  {
    code: 'PANTALLA_INALCANZABLE',
    severity: 'warning',
    description: 'Toda pantalla se alcanza navegando desde la pantalla de entrada.',
    run(graph) {
      if (!graph.uxSpec) return [];
      const salientes = new Map<string, string[]>();
      for (const edge of graph.uxSpec.navigation) {
        salientes.set(edge.fromScreenId, [
          ...(salientes.get(edge.fromScreenId) ?? []),
          edge.toScreenId,
        ]);
      }

      const alcanzadas = new Set<string>();
      const pendientes = [graph.uxSpec.entryScreenId];
      while (pendientes.length > 0) {
        const actual = pendientes.pop()!;
        if (alcanzadas.has(actual)) continue;
        alcanzadas.add(actual);
        pendientes.push(...(salientes.get(actual) ?? []));
      }

      return graph.uxSpec.screens
        .filter((screen) => !alcanzadas.has(screen.id))
        .map((screen) => ({
          message: `La pantalla "${screen.id}" no se alcanza navegando desde "${graph.uxSpec!.entryScreenId}".`,
          refs: [ref('screen', screen.id)],
          suggestedFix: 'Agrega la arista de navegación que lleva a ella.',
        }));
    },
  },
  {
    code: 'PERSONA_SIN_PANTALLA',
    severity: 'warning',
    description: 'Toda persona objetivo tiene al menos una pantalla que puede ver.',
    run(graph) {
      if (!graph.discovery || !graph.uxSpec) return [];
      const conVista = new Set(graph.uxSpec.screens.flatMap((s) => s.visibleToRoles));
      return graph.discovery.targetUsers.personas
        .filter((persona) => !conVista.has(persona.role))
        .map((persona) => ({
          message: `La persona "${persona.id}" (rol "${persona.role}") no puede ver ninguna pantalla.`,
          refs: [ref('screen', persona.id)],
          suggestedFix:
            'Dale visibilidad en las pantallas que le corresponden, o saca la persona si el MVP no la atiende.',
        }));
    },
  },
];

/**
 * Corre todas las reglas sobre el grafo y numera los hallazgos.
 *
 * El id es estable dentro de una corrida —`código` más ordinal— para que el
 * estado pueda mezclar hallazgos por id sin duplicar.
 */
export function runDeterministicRules(graph: ProjectGraph): ConsistencyFinding[] {
  return DETERMINISTIC_RULES.flatMap((rule) =>
    rule.run(graph).map((finding, index) => ({
      id: `${rule.code.toLowerCase().replace(/_/g, '-')}-${index + 1}`,
      detectedBy: 'deterministic' as const,
      code: rule.code,
      message: finding.message,
      severity: rule.severity,
      refs: finding.refs,
      suggestedFix: finding.suggestedFix,
    })),
  );
}

/** Un hallazgo con severidad `error` impide aprobar la etapa; los `warning` solo se anotan. */
export function hasBlockingError(findings: readonly ConsistencyFinding[]): boolean {
  return findings.some((finding) => finding.severity === 'error');
}
