import { z } from 'zod';
import { Confidence, NonEmptyText, Slug } from './common.js';

/**
 * Las cinco arquitecturas base del catálogo. Se modelan con dos ejes
 * independientes (topología y despliegue) para que A5 no las trate como
 * opciones planas y mutuamente incompatibles.
 */
export const ArchitectureId = z.enum([
  'monolito-tradicional',
  'cliente-servidor-desacoplado',
  'microservicios',
  'serverless-baas',
  'contenedores-gestionados',
]);

export const Topology = z.enum(['monolitica', 'desacoplada', 'distribuida']);
export const DeploymentModel = z.enum([
  'servidor-gestionado',
  'gestionado-por-proveedor',
  'contenedores',
]);

/** Ejes puntuados con los que A5 compara candidatas. */
const Puntaje = z.number().int().min(1).max(5);

export const ArchitectureCriterion = z.enum([
  'escala-esperada',
  'complejidad-de-dominio',
  'cargas-asincronas',
  'madurez-operacional',
  'sensibilidad-a-costo',
  'portabilidad',
]);

/**
 * Entrada del catálogo. Vive como dato versionado en Postgres, no como texto
 * fijo en el prompt: así se puede corregir el catálogo sin tocar el agente.
 */
export const ArchitectureCatalogEntry = z.object({
  id: ArchitectureId,
  version: z.number().int().min(1),
  name: NonEmptyText,
  topology: Topology,
  deploymentModel: DeploymentModel,
  summary: NonEmptyText,
  /** Puntaje 1-5 por criterio: qué tan bien encaja esta arquitectura. */
  scores: z.record(ArchitectureCriterion, z.number().int().min(1).max(5)),
  /** Señales concretas de que esta arquitectura es la elección equivocada. */
  antipatterns: z.array(NonEmptyText).min(1),
  tradeoffs: z.array(NonEmptyText).min(1),
});

/** Zona del diagrama en la que se dibuja un componente. */
export const ArchitectureZone = z.enum(['externo', 'nube', 'computo', 'datos']);

/** Flujo dirigido entre dos componentes de la decisión. */
export const ArchitectureConnection = z.object({
  from: Slug,
  to: Slug,
  label: NonEmptyText.max(40),
});

/** Decisión de A5, con la justificación y las alternativas descartadas. */
export const ArchitectureDecision = z.object({
  selectedId: ArchitectureId,
  catalogVersion: z.number().int().min(1),
  rationale: NonEmptyText.describe('Por qué gana, contra los criterios puntuados'),
  /**
   * La arquitectura en una frase para alguien que no es técnico: "una app web
   * que habla con una API propia, en un servidor administrado". Vacía en
   * propuestas anteriores.
   */
  summary: z.string().trim().max(240).default(''),
  /**
   * Lo que pesa en el proyecto, en palabras y con datos de lo aprobado: una
   * nota por criterio ("un laboratorio, ~300 personas"). Acompaña al puntaje
   * de `projectScores`, que solo dice cuánto.
   */
  needs: z
    .array(z.object({ criterion: ArchitectureCriterion, note: NonEmptyText.max(90) }))
    .max(6)
    .default([]),
  /**
   * Puntaje que A5 asignó al proyecto en cada criterio (no el del catálogo).
   *
   * Es un objeto con una propiedad por criterio y no un `z.record`: el
   * `zodOutputFormat` del SDK traduce un record con claves de enum a
   * `properties: {}` con `additionalProperties: false`, y con la salida
   * restringida al schema el modelo solo puede escribir `{}` (ID-203).
   */
  projectScores: z.strictObject(
    Object.fromEntries(ArchitectureCriterion.options.map((criterio) => [criterio, Puntaje])) as {
      [K in z.infer<typeof ArchitectureCriterion>]: typeof Puntaje;
    },
  ),
  rejected: z
    .array(
      z.object({
        id: ArchitectureId,
        reason: NonEmptyText.describe('Motivo del descarte, citando un antipatrón o criterio'),
      }),
    )
    .min(1, 'Debe justificar el descarte de al menos una alternativa'),
  /** Componentes de despliegue concretos derivados de la decisión. */
  components: z
    .array(
      z.object({
        id: Slug,
        name: NonEmptyText,
        responsibility: NonEmptyText,
        technology: NonEmptyText,
        /**
         * Dónde vive el componente en el diagrama: fuera del sistema (personas,
         * proveedores), en la nube, en el cómputo que corre el código o en la
         * capa de datos. Ordena el dibujo sin que A5 tenga que dar coordenadas.
         */
        zone: ArchitectureZone.default('nube'),
        /** Por qué esta tecnología, desde el proyecto o el equipo. Vacío si es externo. */
        why: z.string().trim().max(240).default(''),
        /** Dónde corre, en palabras: "un contenedor en un servidor gestionado". */
        runsOn: z.string().trim().max(160).default(''),
      }),
    )
    .default([]),
  /**
   * Flujos entre componentes, con un rótulo corto (`HTTPS`, `encola`, `SQL`).
   * Son las aristas del diagrama de arquitectura; sin ellas solo hay cajas.
   */
  connections: z.array(ArchitectureConnection).default([]),
  confidence: Confidence,
});

export type ArchitectureId = z.infer<typeof ArchitectureId>;
export type ArchitectureCatalogEntry = z.infer<typeof ArchitectureCatalogEntry>;
export type ArchitectureDecision = z.infer<typeof ArchitectureDecision>;
export type ArchitectureZone = z.infer<typeof ArchitectureZone>;
export type ArchitectureConnection = z.infer<typeof ArchitectureConnection>;

/**
 * Catálogo semilla con las cinco arquitecturas base (versión 1).
 * Vive como datos versionados en la base de datos de Postgres y sirve
 * como referencia por defecto para A5 Architect.
 */
export const DEFAULT_ARCHITECTURE_CATALOG: readonly ArchitectureCatalogEntry[] = [
  {
    id: 'monolito-tradicional',
    version: 1,
    name: 'Monolito Tradicional',
    topology: 'monolitica',
    deploymentModel: 'servidor-gestionado',
    summary:
      'Aplicación monolítica donde frontend y backend (o vistas renderizadas en servidor) residen en una sola base de código desplegada en un servidor gestionado.',
    scores: {
      'escala-esperada': 2,
      'complejidad-de-dominio': 2,
      'cargas-asincronas': 2,
      'madurez-operacional': 5,
      'sensibilidad-a-costo': 5,
      portabilidad: 3,
    },
    antipatterns: [
      'Múltiples equipos grandes trabajando sobre el mismo repositorio requiriendo ciclos de despliegue independientes.',
      'Componentes individuales con requerimientos extremos de escalabilidad asimétrica frente al resto del sistema.',
      'Requisitos estrictos de desacoplamiento tecnológico por módulo.',
    ],
    tradeoffs: [
      'Ventajas: Máxima simplicidad de desarrollo inicial, mínima complejidad operacional y bajo costo de infraestructura.',
      'Desventajas: Escalabilidad principalmente vertical, mayor acoplamiento de código y despliegue indivisible.',
    ],
  },
  {
    id: 'cliente-servidor-desacoplado',
    version: 1,
    name: 'Cliente-Servidor Desacoplado',
    topology: 'desacoplada',
    deploymentModel: 'servidor-gestionado',
    summary:
      'Arquitectura desacoplada donde una interfaz de cliente (SPA/Web/Móvil) consume una API backend centralizada ejecutada en un servidor gestionado. Caso por defecto para la mayoría de productos web.',
    scores: {
      'escala-esperada': 3,
      'complejidad-de-dominio': 3,
      'cargas-asincronas': 3,
      'madurez-operacional': 4,
      'sensibilidad-a-costo': 4,
      portabilidad: 4,
    },
    antipatterns: [
      'Dominios distribuidos de alta complejidad que demandan escalamiento y bases de datos independientes por módulo.',
      'Sistemas ultra-simples donde la sobrecarga de coordinar contratos cliente/servidor supera el beneficio.',
    ],
    tradeoffs: [
      'Ventajas: Separación limpia de frontend y backend, reutilización de la misma API para múltiples clientes.',
      'Desventajas: Necesidad de versionar y coordinar contratos de API y despliegues sincronizados.',
    ],
  },
  {
    id: 'microservicios',
    version: 1,
    name: 'Arquitectura de Microservicios',
    topology: 'distribuida',
    deploymentModel: 'contenedores',
    summary:
      'Conjunto de servicios autónomos e independientes centrados en capacidades de negocio, comunicados mediante API Gateway y mensajería asíncrona con bases de datos desacopladas.',
    scores: {
      'escala-esperada': 5,
      'complejidad-de-dominio': 5,
      'cargas-asincronas': 5,
      'madurez-operacional': 1,
      'sensibilidad-a-costo': 1,
      portabilidad: 5,
    },
    antipatterns: [
      'Proyectos MVP o dominios con menos de 10 entidades y un único equipo pequeño (antipatrón de microservicios prematuros).',
      'Equipos sin madurez operacional ni herramientas de observabilidad distribuida y CI/CD automatizado.',
      'Bases de datos compartidas entre múltiples servicios o transacciones distribuidas como patrón habitual.',
    ],
    tradeoffs: [
      'Ventajas: Escalabilidad independiente, despliegues autónomos por servicio y flexibilidad tecnológica.',
      'Desventajas: Alta sobrecarga operacional, complejidad en consistencia de datos eventual y latencia de red.',
    ],
  },
  {
    id: 'serverless-baas',
    version: 1,
    name: 'Serverless / BaaS',
    topology: 'desacoplada',
    deploymentModel: 'gestionado-por-proveedor',
    summary:
      'Arquitectura orientada a eventos basada en funciones efímeras (FaaS) y servicios gestionados por el proveedor de nube (BaaS), con escalado automático a cero.',
    scores: {
      'escala-esperada': 4,
      'complejidad-de-dominio': 2,
      'cargas-asincronas': 5,
      'madurez-operacional': 4,
      'sensibilidad-a-costo': 4,
      portabilidad: 1,
    },
    antipatterns: [
      'Cargas de trabajo continuas con conexiones persistentes de larga duración (WebSockets prolongados o tareas batch de horas).',
      'Requisito estricto de portabilidad multinube o despliegue en infraestructura on-premise sin vendor lock-in.',
      'Sistemas sensibles a latencias de arranque en frío (cold starts).',
    ],
    tradeoffs: [
      'Ventajas: Facturación exclusivamente por uso, escalado automático a cero y cero administración de servidores.',
      'Desventajas: Fuerte dependencia del proveedor (vendor lock-in), limitaciones de tiempo de ejecución y cold starts.',
    ],
  },
  {
    id: 'contenedores-gestionados',
    version: 1,
    name: 'Contenedores Gestionados en la Nube',
    topology: 'desacoplada',
    deploymentModel: 'contenedores',
    summary:
      'Servicios empaquetados en contenedores Docker y desplegados en entornos gestionados de nube (Azure Container Apps, Cloud Run, ECS), combinando portabilidad y bajo mantenimiento. Es la arquitectura sobre la que se construye Idealize.',
    scores: {
      'escala-esperada': 4,
      'complejidad-de-dominio': 4,
      'cargas-asincronas': 4,
      'madurez-operacional': 3,
      'sensibilidad-a-costo': 3,
      portabilidad: 5,
    },
    antipatterns: [
      'Aplicaciones no contenedorizables o que requieren acceso a hardware especializado directo.',
      'Restricciones de presupuesto donde el costo mínimo mensual de instancias contenedoras excede el presupuesto disponible.',
    ],
    tradeoffs: [
      'Ventajas: Máxima portabilidad basada en estándares Docker/OCI, escalado elástico gestionado y paridad dev/prod.',
      'Desventajas: Requiere pipeline de construcción de imágenes y configuración de registros de contenedores.',
    ],
  },
];
