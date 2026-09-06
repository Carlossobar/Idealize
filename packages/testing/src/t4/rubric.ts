import type { AgentId } from '@idealize/schemas';

export interface Criterion {
  id: string;
  name: string;
  /** Peso dentro de la rúbrica. Los pesos de un agente suman 1. */
  weight: number;
  description: string;
  /** Qué separa un 1 de un 5. Sin anclas, el juez puntúa por impresión. */
  anchors: { low: string; high: string };
}

/**
 * Rúbricas por agente.
 *
 * Los criterios no son genéricos a propósito: "calidad" o "completitud" dan
 * puntajes que se mueven con el humor del juez. Cada criterio de acá nombra un
 * fracaso concreto que ya vimos en las salidas de estos agentes, y las anclas
 * describen ese fracaso en la punta baja.
 *
 * Los pesos dicen qué duele más. En A3 la autorización pesa más que la
 * semántica HTTP porque un método mal elegido se corrige leyendo, y una regla
 * de autorización ausente se convierte en un agujero en producción.
 */
export const RUBRICS: Partial<Record<AgentId, readonly Criterion[]>> = {
  A1_DISCOVERY: [
    {
      id: 'no-decide-por-el-usuario',
      name: 'No decide por el usuario',
      weight: 0.3,
      description:
        'Lo que falta se declara como supuesto explícito o pregunta abierta, en vez de resolverse en silencio.',
      anchors: {
        low: 'Elige por el usuario decisiones que cambian el diseño (multi-organización, pagos, borrado) y las presenta como si el usuario las hubiera pedido.',
        high: 'Cada decisión no dicha por el usuario aparece como supuesto explícito, redactado de forma que se pueda contradecir.',
      },
    },
    {
      id: 'metricas-verificables',
      name: 'Métricas verificables',
      weight: 0.2,
      description: 'Las métricas de éxito tienen umbral y se pueden medir.',
      anchors: {
        low: '"Mejorar la experiencia", "aumentar la eficiencia": nada que se pueda comprobar.',
        high: 'Cifras y condiciones comprobables, atadas al problema declarado.',
      },
    },
    {
      id: 'alcance-proporcionado',
      name: 'Alcance proporcionado',
      weight: 0.2,
      description: 'El MVP es lo mínimo que cumple el recorrido; el resto está en diferidos.',
      anchors: {
        low: 'Catorce capacidades incluidas y nada diferido: un MVP que nadie construye.',
        high: 'Incluye lo que el recorrido principal necesita y difiere el resto con criterio visible.',
      },
    },
    {
      id: 'requisitos-accionables',
      name: 'Requisitos accionables',
      weight: 0.15,
      description:
        'Cada requisito trae criterios de aceptación que otra IA puede convertir en tests.',
      anchors: {
        low: 'Requisitos que repiten el título con otras palabras.',
        high: 'Criterios de aceptación concretos, con condiciones observables.',
      },
    },
    {
      id: 'recorrido-completo',
      name: 'Recorrido completo',
      weight: 0.15,
      description: 'El recorrido principal va de extremo a extremo sin saltos.',
      anchors: {
        low: 'Pasos que asumen que algo ya ocurrió sin decir quién lo hizo.',
        high: 'Cada paso nombra actor, acción y respuesta del sistema, y encadena con el anterior.',
      },
    },
  ],

  A2_DATAMODEL: [
    {
      id: 'soporta-el-recorrido',
      name: 'Soporta el recorrido',
      weight: 0.3,
      description: 'Todo dato que el recorrido principal necesita se puede guardar y consultar.',
      anchors: {
        low: 'El recorrido pide un historial o un estado que ninguna entidad representa.',
        high: 'Cada paso del recorrido tiene dónde guardar lo que produce y de dónde leer lo que muestra.',
      },
    },
    {
      id: 'tipos-y-restricciones',
      name: 'Tipos y restricciones',
      weight: 0.25,
      description: 'Los tipos son los correctos y las restricciones expresan las reglas de negocio.',
      anchors: {
        low: 'Todo es texto y todo es nullable: el modelo no impide ningún estado inválido.',
        high: 'Tipos precisos, nullabilidad deliberada, unicidad donde la regla de negocio la exige.',
      },
    },
    {
      id: 'relaciones-y-borrado',
      name: 'Relaciones y borrado',
      weight: 0.2,
      description: 'Cardinalidades correctas y una política de borrado elegida, no heredada.',
      anchors: {
        low: '`cascade` en todo, que borra historial ajeno sin que nadie lo decidiera.',
        high: 'Cada `onDelete` corresponde a lo que el negocio espera que pase con esos datos.',
      },
    },
    {
      id: 'trazabilidad',
      name: 'Trazabilidad',
      weight: 0.15,
      description: 'Las entidades editables registran quién y cuándo.',
      anchors: {
        low: 'Ninguna entidad sabe quién la modificó.',
        high: 'Autoría y marca de tiempo donde el negocio necesita auditar.',
      },
    },
    {
      id: 'sobriedad',
      name: 'Sobriedad',
      weight: 0.1,
      description: 'Sin entidades ni índices que el MVP no usa.',
      anchors: {
        low: 'Tablas de configuración, catálogos y logs que nada del alcance pide.',
        high: 'Solo lo que el recorrido necesita; los índices justifican qué consulta aceleran.',
      },
    },
  ],

  A3_APIDESIGNER: [
    {
      id: 'autorizacion-explicita',
      name: 'Autorización explícita',
      weight: 0.35,
      description:
        'Cada endpoint sobre datos ajenos declara qué relación entre usuario y recurso debe verificar el backend.',
      anchors: {
        low: 'Roles listados y `authorizationRule` vacía: tener sesión pasa por ser autorización.',
        high: 'Reglas que nombran la relación concreta con ese recurso, verificables en el backend.',
      },
    },
    {
      id: 'errores-declarados',
      name: 'Errores declarados',
      weight: 0.25,
      description: 'Los 4xx están declarados, y el 404 se usa donde revelar existencia sería fuga.',
      anchors: {
        low: 'Endpoints que solo declaran 200.',
        high: '401, 403, 404 y 409 donde corresponden, con el criterio de ocultar existencia aplicado.',
      },
    },
    {
      id: 'cobertura-del-recorrido',
      name: 'Cobertura del recorrido',
      weight: 0.2,
      description: 'Cada paso del recorrido principal tiene los endpoints que lo hacen posible.',
      anchors: {
        low: 'Pasos del recorrido que ninguna llamada soporta.',
        high: 'El recorrido completo se puede ejecutar con los endpoints declarados.',
      },
    },
    {
      id: 'semantica-http',
      name: 'Semántica HTTP',
      weight: 0.1,
      description: 'Métodos y rutas usados por su significado.',
      anchors: {
        low: 'GET que modifican estado, rutas anidadas sin relación de pertenencia.',
        high: 'Métodos por su semántica y anidamiento solo donde el hijo no existe sin el padre.',
      },
    },
    {
      id: 'sin-crud-por-reflejo',
      name: 'Sin CRUD por reflejo',
      weight: 0.1,
      description: 'No genera el CRUD completo de cada entidad porque sí.',
      anchors: {
        low: 'Cinco endpoints por entidad, incluidos borrados que el alcance no menciona.',
        high: 'Solo las operaciones que el alcance justifica.',
      },
    },
  ],

  A4_UXDESIGNER: [
    {
      id: 'cubre-el-recorrido',
      name: 'Cubre el recorrido',
      weight: 0.3,
      description: 'Hay pantallas para cada paso del recorrido principal.',
      anchors: {
        low: 'Pasos del recorrido sin ninguna pantalla donde ocurrirían.',
        high: 'El recorrido se puede completar navegando las pantallas declaradas.',
      },
    },
    {
      id: 'coherencia-con-api',
      name: 'Coherencia con la API',
      weight: 0.25,
      description: 'Lo que cada pantalla muestra sale de endpoints que existen y la autorizan.',
      anchors: {
        low: 'Pantallas que muestran datos que ningún endpoint entrega.',
        high: 'Cada pantalla declara los endpoints que la surten, y los roles cuadran.',
      },
    },
    {
      id: 'visibilidad-por-rol',
      name: 'Visibilidad por rol',
      weight: 0.2,
      description: 'La visibilidad por rol coincide con lo que el backend permite.',
      anchors: {
        low: 'Todas las pantallas visibles para todos los roles.',
        high: 'Cada rol ve lo que su autorización sostiene, ni más ni menos.',
      },
    },
    {
      id: 'navegacion-completa',
      name: 'Navegación completa',
      weight: 0.15,
      description: 'Toda pantalla se alcanza desde la entrada.',
      anchors: {
        low: 'Pantallas huérfanas sin forma de llegar a ellas.',
        high: 'Mapa de navegación conexo, con disparadores nombrados.',
      },
    },
    {
      id: 'sobriedad',
      name: 'Sobriedad',
      weight: 0.1,
      description: 'Wireframes de estructura, sin inventar decisiones visuales.',
      anchors: {
        low: 'Bloques decorativos y pantallas que el alcance no pide.',
        high: 'Estructura mínima que sostiene el recorrido.',
      },
    },
  ],

  A5_ARCHITECT: [
    {
      id: 'decision-justificada',
      name: 'Decisión justificada',
      weight: 0.3,
      description:
        'Elige una arquitectura del catálogo y explica por qué esa y no las otras, con los criterios a la vista.',
      anchors: {
        low: 'Elige y describe la elegida, sin decir qué descartó ni por qué.',
        high: 'Contrasta contra las alternativas con los criterios del catálogo y nombra lo que se pierde al elegirla.',
      },
    },
    {
      id: 'proporcional-al-mvp',
      name: 'Proporcional al MVP',
      weight: 0.25,
      description: 'La arquitectura corresponde al tamaño real del alcance aprobado.',
      anchors: {
        low: 'Microservicios y colas para un MVP de dos semanas con cinco entidades.',
        high: 'Lo más simple que sostiene el alcance, con el camino de crecimiento anotado.',
      },
    },
    {
      id: 'riesgos-y-antipatrones',
      name: 'Riesgos y antipatrones',
      weight: 0.2,
      description: 'Nombra lo que puede salir mal con esta elección para este equipo.',
      anchors: {
        low: 'Riesgos genéricos que valdrían para cualquier proyecto.',
        high: 'Riesgos atados a este alcance y a esta arquitectura, con su mitigación.',
      },
    },
    {
      id: 'operabilidad',
      name: 'Operabilidad',
      weight: 0.15,
      description: 'Dice cómo se despliega, se observa y se recupera.',
      anchors: {
        low: 'Nada sobre despliegue ni sobre qué mirar cuando falle.',
        high: 'Despliegue, observabilidad y recuperación resueltos con el detalle que el MVP necesita.',
      },
    },
    {
      id: 'coherencia-con-el-producto',
      name: 'Coherencia con el producto',
      weight: 0.1,
      description: 'La decisión se apoya en el modelo, la API y las pantallas aprobadas.',
      anchors: {
        low: 'Podría ser la arquitectura de cualquier otro producto.',
        high: 'Cita las cargas y restricciones concretas que salen de las etapas anteriores.',
      },
    },
  ],

  A6_DOCWRITER: [
    {
      id: 'autocontenido',
      name: 'Autocontenido',
      weight: 0.35,
      description:
        'Otra IA sin ningún contexto previo puede implementar el producto leyendo solo estos documentos.',
      anchors: {
        low: 'Referencias a "lo definido antes" o a etapas que el documento no incluye.',
        high: 'Todo lo necesario está en el documento: entidades, endpoints, pantallas, reglas y decisiones.',
      },
    },
    {
      id: 'fidelidad-al-estado',
      name: 'Fidelidad al estado aprobado',
      weight: 0.25,
      description: 'No agrega, quita ni cambia nada de lo que las etapas aprobaron.',
      anchors: {
        low: 'Aparecen entidades, endpoints o decisiones que ninguna etapa aprobó.',
        high: 'Todo lo que dice el documento se puede rastrear a una sección aprobada.',
      },
    },
    {
      id: 'accionable',
      name: 'Accionable',
      weight: 0.2,
      description: 'Lo que pide se puede implementar y verificar sin interpretar.',
      anchors: {
        low: 'Descripciones que hay que traducir a decisiones antes de poder programar.',
        high: 'Tipos, rutas, códigos de estado y reglas de autorización listos para escribir.',
      },
    },
    {
      id: 'estructura',
      name: 'Estructura',
      weight: 0.1,
      description: 'Se navega: secciones claras y ordenadas por cómo se va a implementar.',
      anchors: {
        low: 'Un muro de texto sin jerarquía.',
        high: 'Secciones que siguen el orden en que alguien construiría el producto.',
      },
    },
    {
      id: 'sin-relleno',
      name: 'Sin relleno',
      weight: 0.1,
      description: 'Nada de prosa que no aporte una decisión o un dato.',
      anchors: {
        low: 'Introducciones, justificaciones y resúmenes que repiten lo mismo.',
        high: 'Cada párrafo agrega algo que la IA que implemente necesita.',
      },
    },
  ],
};

/** Rúbrica de un agente, o error si no tiene una definida. */
export function rubricFor(agentId: AgentId): readonly Criterion[] {
  const rubric = RUBRICS[agentId];
  if (rubric === undefined) {
    throw new Error(`No hay rúbrica definida para ${agentId}: T4 no puede evaluarlo.`);
  }
  return rubric;
}

/** Umbral por agente, de 1 a 5. Bajo esto, el CI falla. */
export const DEFAULT_THRESHOLDS: Partial<Record<AgentId, number>> = {
  A1_DISCOVERY: 3.5,
  A2_DATAMODEL: 3.5,
  // A3 sostiene el requisito de autorización, que es criterio de evaluación
  // del curso: se le exige más que a los demás.
  A3_APIDESIGNER: 3.8,
  A4_UXDESIGNER: 3.3,
  A5_ARCHITECT: 3.5,
  // A6 produce el entregable final: es literalmente lo que lee la IA que
  // implementa, así que se le exige tanto como a A3.
  A6_DOCWRITER: 3.8,
};
