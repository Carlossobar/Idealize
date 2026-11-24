import {
  ApiSpec,
  ArchitectureDecision,
  DataModel,
  DiscoveryOutput,
  UnitTestPlan,
  UxSpec,
  type CopilotReply,
  type CopilotSuggestion,
  type StageId,
} from '@idealize/schemas';
import type { z } from 'zod';
import {
  CANDIDATE_BLOCK_TITLE,
  QUESTION_HEADING,
  approvedBlockTitle,
  stageFromContent,
} from './copilot.js';

/**
 * Respuestas del copiloto en modo demo.
 *
 * No hay modelo detrás, así que no se puede responder la pregunta en sí; lo
 * que sí se puede es leer el contexto que la API armó y comentar algo cierto
 * sobre el proyecto: cuántas tablas tiene, qué endpoint no declara sus
 * errores, qué pantalla no consume nada. Así la conversación se puede probar
 * de punta a punta sin llave de API, y la respuesta avisa que es una demo.
 */
export function demoCopilotReply(content: string): CopilotReply {
  const etapa = stageFromContent(content);
  const pregunta = content.split(QUESTION_HEADING).at(-1)?.trim() ?? '';
  const { resumen, sugerencia } = comentario(etapa, content);

  return {
    answer: [
      `Modo demo: respondo con lo que leo del proyecto, sin un modelo detrás, así que no puedo razonar sobre "${recortar(pregunta, 80)}".`,
      resumen,
    ].join(' '),
    suggestion: sugerencia,
    followUps: SEGUIMIENTO[grupo(etapa)],
  };
}

type Grupo = 'discovery' | 'datos' | 'api' | 'frontend' | 'arquitectura' | 'tests' | 'general';

function grupo(etapa: StageId | null): Grupo {
  switch (etapa) {
    case 'problem-definition':
    case 'target-users':
    case 'mvp-scope':
      return 'discovery';
    case 'data-model':
      return 'datos';
    case 'api-design':
      return 'api';
    case 'frontend-design':
      return 'frontend';
    case 'architecture':
      return 'arquitectura';
    case 'unit-tests':
      return 'tests';
    default:
      return 'general';
  }
}

const SEGUIMIENTO: Record<Grupo, string[]> = {
  discovery: [
    '¿Qué supuesto conviene confirmar primero?',
    '¿La métrica de éxito se puede medir desde el día uno?',
    '¿Falta algún usuario en el recorrido principal?',
  ],
  datos: [
    '¿Qué pasa si borro un registro que otros referencian?',
    '¿Me falta algún índice para las consultas frecuentes?',
    '¿Alguna tabla sobra para el MVP?',
  ],
  api: [
    '¿Qué endpoints puede llamar cada rol?',
    '¿Qué errores devuelve el endpoint principal?',
    '¿Falta algún endpoint para el recorrido?',
  ],
  frontend: [
    '¿Qué pantalla ve primero cada rol?',
    '¿Alguna pantalla no consume la API?',
    '¿Cómo se navega entre las pantallas?',
  ],
  arquitectura: [
    '¿Por qué se descartó la alternativa más barata?',
    '¿Qué componente es el más caro de operar?',
    '¿Qué cambia si la escala se multiplica por diez?',
  ],
  tests: [
    '¿Qué regla de negocio queda sin probar?',
    '¿Qué casos límite faltan en la regla más crítica?',
    '¿Qué dependencias conviene simular?',
  ],
  general: [
    '¿En qué etapa está el proyecto?',
    '¿Qué decisiones quedan pendientes?',
    '¿Qué falta para tener la especificación completa?',
  ],
};

/** JSON de un bloque del contexto por su título, o null si no está o no se puede leer. */
function bloque(content: string, titulo: string): unknown {
  const inicio = content.indexOf(`## ${titulo}`);
  if (inicio === -1) return null;
  const apertura = content.indexOf('```json', inicio);
  const cierre = content.indexOf('```', apertura + 7);
  if (apertura === -1 || cierre === -1) return null;
  try {
    return JSON.parse(content.slice(apertura + 7, cierre));
  } catch {
    // Una sección recortada por tamaño no es JSON válido: se trata como ausente.
    return null;
  }
}

/** La propuesta en revisión si corresponde a la etapa, o la sección aprobada. */
function leer<S extends z.ZodType>(
  content: string,
  seccion: string,
  schema: S,
): { valor: z.output<S>; enRevision: boolean } | null {
  const candidato = schema.safeParse(bloque(content, CANDIDATE_BLOCK_TITLE));
  if (candidato.success) return { valor: candidato.data, enRevision: true };
  const aprobado = schema.safeParse(bloque(content, approvedBlockTitle(seccion)));
  return aprobado.success ? { valor: aprobado.data, enRevision: false } : null;
}

const recortar = (texto: string, max: number) =>
  texto.length > max ? `${texto.slice(0, max - 1)}…` : texto;

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function comentario(
  etapa: StageId | null,
  content: string,
): { resumen: string; sugerencia: CopilotSuggestion | null } {
  const sinDatos = {
    resumen: 'Todavía no veo contenido de esta etapa: cuando el agente proponga algo, lo comento.',
    sugerencia: null,
  };

  switch (grupo(etapa)) {
    case 'discovery': {
      const d = leer(content, 'discovery', DiscoveryOutput);
      if (!d) return sinDatos;
      const supuesto = d.valor.mvpScope.assumptions[0];
      return {
        resumen: `El Discovery tiene ${plural(d.valor.requirements.length, 'requisito', 'requisitos')}, ${plural(d.valor.targetUsers.personas.length, 'persona objetivo', 'personas objetivo')} y ${plural(d.valor.mvpScope.assumptions.length, 'supuesto', 'supuestos')} por confirmar.`,
        sugerencia: supuesto
          ? {
              kind: 'pregunta',
              title: 'Confirmar un supuesto antes de aprobar',
              detail: `"${recortar(supuesto, 160)}" es una decisión del negocio: si es falsa, cambia el modelo de datos.`,
              changeRequest: d.enRevision
                ? `Confirma con el usuario o explicita como regla de negocio el supuesto: "${recortar(supuesto, 200)}".`
                : null,
            }
          : null,
      };
    }
    case 'datos': {
      const d = leer(content, 'dataModel', DataModel);
      if (!d) return sinDatos;
      const m = d.valor;
      const indexadas = new Set(
        m.indexes.flatMap((i) => i.attributeIds.map((a) => `${i.entityId}.${a}`)),
      );
      const fkSinIndice = m.relationships.find(
        (r) =>
          r.foreignKeyAttributeId && !indexadas.has(`${r.fromEntityId}.${r.foreignKeyAttributeId}`),
      );
      const tabla = (id: string) => m.entities.find((e) => e.id === id)?.tableName ?? id;
      const columna = (entidad: string, atributo: string) =>
        m.entities.find((e) => e.id === entidad)?.attributes.find((a) => a.id === atributo)?.name ??
        atributo;
      return {
        resumen: `El modelo tiene ${plural(m.entities.length, 'tabla', 'tablas')}, ${plural(m.relationships.length, 'relación', 'relaciones')} y ${plural(m.indexes.length, 'índice', 'índices')}.`,
        sugerencia:
          fkSinIndice && fkSinIndice.foreignKeyAttributeId
            ? {
                kind: 'cambio',
                title: `Índice en ${tabla(fkSinIndice.fromEntityId)} (${columna(fkSinIndice.fromEntityId, fkSinIndice.foreignKeyAttributeId)})`,
                detail: `La clave foránea ${tabla(fkSinIndice.fromEntityId)}.${columna(fkSinIndice.fromEntityId, fkSinIndice.foreignKeyAttributeId)} no tiene índice: los joins y el borrado en ${tabla(fkSinIndice.toEntityId)} van a recorrer la tabla completa.`,
                changeRequest: d.enRevision
                  ? `Agrega un índice en ${tabla(fkSinIndice.fromEntityId)} sobre ${columna(fkSinIndice.fromEntityId, fkSinIndice.foreignKeyAttributeId)} para acelerar los joins con ${tabla(fkSinIndice.toEntityId)}.`
                  : null,
              }
            : null,
      };
    }
    case 'api': {
      const d = leer(content, 'apiSpec', ApiSpec);
      if (!d) return sinDatos;
      const endpoints = d.valor.endpoints;
      const sinErrores = endpoints.find((e) => !e.responses.some((r) => r.status >= 400));
      const publico = endpoints.find((e) => e.allowedRoles.length === 0);
      const firma = (e: (typeof endpoints)[number]) => `${e.method} ${e.path}`;
      const sugerencia: CopilotSuggestion | null = sinErrores
        ? {
            kind: 'riesgo',
            title: `${firma(sinErrores)} no declara errores`,
            detail:
              'Sin sus 4xx, quien implemente tiene que inventar qué responder cuando la petición no es válida.',
            changeRequest: d.enRevision
              ? `Declara las respuestas 4xx de ${firma(sinErrores)}: validación, permisos y recurso inexistente.`
              : null,
          }
        : publico
          ? {
              kind: 'pregunta',
              title: `${firma(publico)} es público`,
              detail:
                'No declara roles: cualquiera sin sesión lo puede llamar. Conviene confirmar que es a propósito.',
              changeRequest: null,
            }
          : null;
      return {
        resumen: `La API tiene ${plural(endpoints.length, 'endpoint', 'endpoints')} bajo ${d.valor.basePath}.`,
        sugerencia,
      };
    }
    case 'frontend': {
      const d = leer(content, 'uxSpec', UxSpec);
      if (!d) return sinDatos;
      const pantallas = d.valor.screens;
      const aislada = pantallas.find((s) => s.consumesEndpointIds.length === 0);
      return {
        resumen: `El diseño tiene ${plural(pantallas.length, 'pantalla', 'pantallas')} y ${plural(d.valor.navigation.length, 'transición', 'transiciones')} en el mapa de navegación.`,
        sugerencia: aislada
          ? {
              kind: 'riesgo',
              title: `"${aislada.name}" no consume la API`,
              detail: `La pantalla ${aislada.route} no declara endpoints: o es estática o le falta de dónde sacar sus datos.`,
              changeRequest: d.enRevision
                ? `Declara qué endpoints consume la pantalla "${aislada.name}" (${aislada.route}), o explica por qué es estática.`
                : null,
            }
          : null,
      };
    }
    case 'arquitectura': {
      const d = leer(content, 'architecture', ArchitectureDecision);
      if (!d) return sinDatos;
      return {
        resumen: `La arquitectura elegida es ${d.valor.selectedId}, con ${plural(d.valor.components.length, 'componente', 'componentes')} y ${plural(d.valor.rejected.length, 'alternativa descartada', 'alternativas descartadas')}.`,
        sugerencia: {
          kind: 'pregunta',
          title: 'Confirmar el presupuesto mensual',
          detail: `La sensibilidad a costo pesa ${d.valor.projectScores['sensibilidad-a-costo'] ?? '?'}/5 en la decisión y nadie dio un monto: si el presupuesto es mínimo, cambia la elección.`,
          changeRequest: null,
        },
      };
    }
    case 'tests': {
      const d = leer(content, 'unitTests', UnitTestPlan);
      if (!d) return sinDatos;
      const casos = d.valor.cases;
      const cubiertas = new Set(casos.flatMap((caso) => caso.businessRuleIds));
      const reglas = leer(content, 'discovery', DiscoveryOutput)?.valor.businessRules ?? [];
      const sinCaso = reglas.find((regla) => !cubiertas.has(regla.id));
      return {
        resumen: `Hay ${plural(casos.length, 'caso unitario', 'casos unitarios')} que cubren ${plural(cubiertas.size, 'regla de negocio', 'reglas de negocio')}.`,
        sugerencia: sinCaso
          ? {
              kind: 'riesgo',
              title: `La regla "${sinCaso.id}" no tiene casos`,
              detail: `"${sinCaso.statement}" no aparece en ningún caso unitario: la IA que implemente no va a saber cómo probarla.`,
              changeRequest: d.enRevision
                ? `Agrega al menos un caso unitario que verifique la regla "${sinCaso.id}", con un caso negativo o límite.`
                : null,
            }
          : null,
      };
    }
    default:
      return {
        resumen: 'Elige una etapa del proyecto y te comento lo que propuso su agente.',
        sugerencia: null,
      };
  }
}
