import { z } from 'zod';
import { NonEmptyText } from '../common.js';
import { DiscoveryOutput } from '../discovery.js';
import { DataModel } from '../data-model.js';
import { ApiSpec } from '../api-spec.js';
import { UxSpec } from '../ux-spec.js';
import { ArchitectureCatalogEntry, ArchitectureDecision } from '../architecture.js';
import { GeneratedDocuments } from '../documents.js';
import { ProjectState } from '../project-state.js';
import { AgentFeedback, defineAgent } from './contracts.js';

/**
 * A1 Discovery — la única entrada es la idea informal. Todo lo demás lo
 * pregunta o lo infiere, y lo que no puede inferir lo deja como pregunta
 * abierta para que V2 la clasifique.
 */
export const A1Input = z.object({
  title: NonEmptyText,
  rawIdea: NonEmptyText,
  /** Documentos que el usuario adjuntó, en texto (ID-196). */
  documents: z.array(z.object({ name: NonEmptyText, text: NonEmptyText })).default([]),
  feedback: AgentFeedback,
});

export const A1_Discovery = defineAgent({
  id: 'A1_DISCOVERY',
  kind: 'specialist',
  stages: ['problem-definition', 'target-users', 'mvp-scope'],
  defaultModel: 'claude-sonnet-5-5',
  description:
    'Convierte una idea informal en problema, usuarios objetivo, alcance MVP, recorrido principal, requisitos, reglas de negocio y casos borde.',
  input: A1Input,
  output: DiscoveryOutput,
});

/** A2 DataModel — parte del Discovery ya aprobado. */
export const A2Input = z.object({
  discovery: DiscoveryOutput,
  feedback: AgentFeedback,
});

export const A2_DataModel = defineAgent({
  id: 'A2_DATAMODEL',
  kind: 'specialist',
  stages: ['data-model'],
  defaultModel: 'claude-sonnet-5-5',
  description:
    'Deriva el modelo físico de base de datos: entidades, atributos tipados, PK/FK, cardinalidades e índices justificados.',
  input: A2Input,
  output: DataModel,
});

/** A3 ApiDesigner — el modelo de datos aprobado es vinculante para los endpoints. */
export const A3Input = z.object({
  discovery: DiscoveryOutput,
  dataModel: DataModel,
  feedback: AgentFeedback,
});

export const A3_ApiDesigner = defineAgent({
  id: 'A3_APIDESIGNER',
  kind: 'specialist',
  stages: ['api-design'],
  defaultModel: 'claude-sonnet-5-5',
  defaultEffort: 'low',
  description:
    'Especifica endpoints con método, ruta, parámetros, cuerpo, respuestas 2xx/4xx/5xx y la regla de autorización que el backend debe verificar.',
  input: A3Input,
  output: ApiSpec,
});

/** A4 UxDesigner — las pantallas consumen endpoints que A3 ya declaró. */
export const A4Input = z.object({
  discovery: DiscoveryOutput,
  dataModel: DataModel,
  apiSpec: ApiSpec,
  feedback: AgentFeedback,
});

export const A4_UxDesigner = defineAgent({
  id: 'A4_UXDESIGNER',
  kind: 'specialist',
  stages: ['frontend-design'],
  defaultModel: 'claude-sonnet-5-5',
  defaultEffort: 'low',
  description:
    'Produce el inventario de pantallas, el mapa de navegación, wireframes de baja fidelidad y la visibilidad por rol.',
  input: A4Input,
  output: UxSpec,
});

/**
 * A5 Architect — recibe el catálogo como dato, no como texto en el prompt.
 * Así el catálogo se corrige versionándolo en la base, sin tocar el agente.
 */
export const A5Input = z.object({
  discovery: DiscoveryOutput,
  dataModel: DataModel,
  apiSpec: ApiSpec,
  uxSpec: UxSpec,
  catalog: z
    .array(ArchitectureCatalogEntry)
    .length(5, 'El catálogo base tiene cinco arquitecturas'),
  feedback: AgentFeedback,
});

export const A5_Architect = defineAgent({
  id: 'A5_ARCHITECT',
  kind: 'specialist',
  stages: ['architecture'],
  defaultModel: 'claude-opus-5-5',
  description:
    'Selecciona una de las cinco arquitecturas base contra el catálogo versionado y justifica el descarte de las alternativas.',
  input: A5Input,
  output: ArchitectureDecision,
});

/** A6 DocWriter — necesita el estado completo para que los .md sean autocontenidos. */
export const A6Input = z.object({
  state: ProjectState,
  feedback: AgentFeedback,
});

export const A6_DocWriter = defineAgent({
  id: 'A6_DOCWRITER',
  kind: 'specialist',
  stages: ['final-review'],
  defaultModel: 'claude-opus-5-5',
  defaultEffort: 'low',
  description:
    'Compila especificacion-producto.md y arquitectura.md, autocontenidos y sin referencias colgantes.',
  input: A6Input,
  output: GeneratedDocuments,
});
