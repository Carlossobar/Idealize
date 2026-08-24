import type { z } from 'zod';
import type {
  ApiSpec,
  ArchitectureDecision,
  DataModel,
  DiscoveryOutput,
  UxSpec,
} from '../src/index.js';

export const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
export const RUN_ID = '22222222-2222-4222-8222-222222222222';
export const USER_ID = '33333333-3333-4333-8333-333333333333';
export const NOW = '2026-08-23T12:00:00.000Z';

export const validDiscovery: z.input<typeof DiscoveryOutput> = {
  problem: {
    statement: 'Los equipos pequeños pierden horas coordinando turnos de soporte por chat.',
    context: 'Hoy la rotación vive en una planilla que nadie actualiza a tiempo.',
    currentWorkarounds: ['Planilla compartida', 'Mensajes fijados en el chat del equipo'],
    successMetrics: [
      {
        id: 'tiempo-de-armado',
        metric: 'Tiempo para armar la rotación mensual',
        target: 'Menos de 10 minutos',
      },
    ],
    outOfScope: ['Facturación de horas extra'],
  },
  targetUsers: {
    personas: [
      {
        id: 'lider-de-soporte',
        name: 'Líder de soporte',
        role: 'lider',
        goals: ['Armar la rotación sin conflictos'],
        painPoints: ['Descubre los choques de turno cuando ya pasaron'],
        technicalProficiency: 'media',
      },
      {
        id: 'agente-de-turno',
        name: 'Agente de turno',
        role: 'agente',
        goals: ['Saber cuándo le toca'],
        painPoints: [],
        technicalProficiency: 'baja',
      },
    ],
    primaryPersonaId: 'lider-de-soporte',
  },
  mvpScope: {
    primaryJourney: [
      {
        order: 1,
        actorPersonaId: 'lider-de-soporte',
        action: 'Crea una rotación para el mes',
        systemResponse: 'El sistema genera los turnos y avisa los choques',
      },
    ],
    includedCapabilities: ['Crear rotación', 'Ver turno propio'],
    deferredCapabilities: ['Intercambio de turnos entre agentes'],
    assumptions: ['Todos los agentes están en la misma zona horaria'],
  },
  requirements: [
    {
      id: 'crear-rotacion',
      kind: 'funcional',
      statement: 'El líder puede crear una rotación mensual',
      priority: 'must',
      personaIds: ['lider-de-soporte'],
      acceptanceCriteria: ['Dada una lista de agentes, se generan turnos sin solapamiento'],
    },
  ],
  businessRules: [
    {
      id: 'sin-turnos-solapados',
      statement: 'Un agente no puede tener dos turnos que se solapen',
      enforcedAt: 'ambos',
      relatedRefs: [{ kind: 'requirement', id: 'crear-rotacion' }],
    },
  ],
  edgeCases: [
    {
      id: 'agente-sin-disponibilidad',
      scenario: 'Ningún agente está disponible para un turno',
      expectedBehavior: 'El turno queda marcado como descubierto y se avisa al líder',
      severity: 'alta',
    },
  ],
  confidence: 0.8,
};

export const validDataModel: z.input<typeof DataModel> = {
  entities: [
    {
      id: 'agente',
      name: 'Agente',
      tableName: 'agente',
      description: 'Persona que cubre turnos de soporte',
      attributes: [
        {
          id: 'id',
          name: 'id',
          type: 'uuid',
          nullable: false,
          description: 'Identificador del agente',
        },
        {
          id: 'nombre',
          name: 'nombre',
          type: 'varchar',
          typeParams: '120',
          nullable: false,
          description: 'Nombre visible del agente',
        },
      ],
      primaryKey: ['id'],
    },
    {
      id: 'turno',
      name: 'Turno',
      tableName: 'turno',
      description: 'Bloque de tiempo cubierto por un agente',
      attributes: [
        { id: 'id', name: 'id', type: 'uuid', nullable: false, description: 'Identificador' },
        {
          id: 'agente-id',
          name: 'agente_id',
          type: 'uuid',
          nullable: false,
          description: 'Agente asignado',
        },
        {
          id: 'inicio',
          name: 'inicio',
          type: 'timestamptz',
          nullable: false,
          description: 'Inicio del turno',
        },
      ],
      primaryKey: ['id'],
    },
  ],
  relationships: [
    {
      id: 'turno-pertenece-a-agente',
      fromEntityId: 'turno',
      toEntityId: 'agente',
      cardinality: 'N:1',
      foreignKeyAttributeId: 'agente-id',
      onDelete: 'restrict',
      description: 'Cada turno lo cubre un agente',
    },
  ],
  indexes: [
    {
      id: 'turno-por-agente-e-inicio',
      entityId: 'turno',
      attributeIds: ['agente-id', 'inicio'],
      unique: false,
      rationale: 'Acelera la consulta de turnos de un agente en un rango de fechas',
    },
  ],
  confidence: 0.75,
};

export const validApiSpec: z.input<typeof ApiSpec> = {
  basePath: '/api',
  endpoints: [
    {
      id: 'listar-turnos',
      method: 'GET',
      path: '/rotaciones/{rotacionId}/turnos',
      summary: 'Lista los turnos de una rotación',
      params: [
        {
          name: 'rotacionId',
          in: 'path',
          type: 'uuid',
          required: true,
          description: 'Rotación consultada',
        },
      ],
      responses: [
        { status: 200, description: 'Listado de turnos', bodyShape: 'Turno[]' },
        { status: 403, description: 'El usuario no pertenece al proyecto', bodyShape: null },
        { status: 404, description: 'La rotación no existe', bodyShape: null },
      ],
      touchesEntityIds: ['turno'],
      allowedRoles: ['lider', 'agente'],
      authorizationRule: 'El usuario debe ser miembro del proyecto dueño de la rotación',
    },
  ],
  confidence: 0.7,
};

export const validUxSpec: z.input<typeof UxSpec> = {
  screens: [
    {
      id: 'calendario-de-turnos',
      name: 'Calendario de turnos',
      route: '/turnos',
      purpose: 'Ver la rotación del mes',
      visibleToRoles: ['lider', 'agente'],
      blocks: [
        { id: 'encabezado-mes', kind: 'encabezado', label: 'Mes en curso', children: [] },
        { id: 'tabla-turnos', kind: 'tabla', label: 'Turnos del mes', children: [] },
      ],
      consumesEndpointIds: ['listar-turnos'],
      showsEntityIds: ['turno'],
    },
  ],
  navigation: [],
  entryScreenId: 'calendario-de-turnos',
  confidence: 0.65,
};

export const validArchitectureDecision: z.input<typeof ArchitectureDecision> = {
  selectedId: 'cliente-servidor-desacoplado',
  catalogVersion: 1,
  rationale:
    'Escala esperada baja y dominio simple: una SPA contra una API REST cubre el caso sin costo operacional extra.',
  projectScores: {
    'escala-esperada': 2,
    'complejidad-de-dominio': 2,
    'cargas-asincronas': 1,
    'madurez-operacional': 2,
    'sensibilidad-a-costo': 4,
    portabilidad: 3,
  },
  rejected: [
    {
      id: 'microservicios',
      reason: 'Antipatrón: dominio de dos entidades no justifica servicios independientes',
    },
  ],
  components: [
    {
      id: 'api-rest',
      name: 'API REST',
      responsibility: 'Reglas de negocio y autorización',
      technology: 'Node.js + Express',
    },
  ],
  confidence: 0.85,
};
