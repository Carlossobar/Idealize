import { z } from 'zod';
import { NonEmptyText, Timestamp, UserId } from './common.js';
import { StageId } from './stages.js';

/**
 * Roles dentro de un proyecto, del que más puede al que menos.
 *
 * No hay rol "público": un proyecto es privado por defecto y el acceso existe
 * solo si hay membresía. Quien no aparece en la tabla no ve nada, tenga el id
 * que tenga.
 */
export const ProjectRole = z.enum(['owner', 'editor', 'viewer']);

/** Orden de capacidad. Un rol puede todo lo que puede cualquiera por debajo. */
export const ROLE_RANK: Record<ProjectRole, number> = {
  viewer: 0,
  editor: 1,
  owner: 2,
};

export type ProjectRole = z.infer<typeof ProjectRole>;

/** `role` alcanza para lo que exige `required`. */
export function roleSatisfies(role: ProjectRole, required: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[required];
}

/** Usuario de la plataforma tal como se expone: sin credenciales, nunca. */
export const PlatformUser = z.object({
  id: UserId,
  email: z.email(),
  displayName: NonEmptyText,
  /** Proveedor de identidad externo, o `null` si la cuenta es local. */
  externalProvider: NonEmptyText.nullable().default(null),
  createdAt: Timestamp,
  version: z.number().int().min(1),
});

export const ProjectSummary = z.object({
  id: z.uuid(),
  title: NonEmptyText,
  rawIdea: NonEmptyText,
  ownerId: UserId,
  currentStage: StageId,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  version: z.number().int().min(1),
});

export const Membership = z.object({
  projectId: z.uuid(),
  userId: UserId,
  role: ProjectRole,
  invitedBy: UserId.nullable().default(null),
  createdAt: Timestamp,
});

/** Membresía con lo que la interfaz necesita para mostrar a la persona. */
export const MemberWithUser = Membership.extend({
  email: z.email(),
  displayName: NonEmptyText,
});

/** Decisión humana sobre una etapa, tal como queda registrada. */
export const StageDecision = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  runId: z.uuid(),
  stage: StageId,
  decision: z.enum(['approved', 'rejected']),
  decidedBy: UserId,
  decidedAt: Timestamp,
  comment: NonEmptyText.nullable().default(null),
  rejectionNotes: z.array(NonEmptyText).default([]),
});

export const AuditEntityType = z.enum([
  'user',
  'project',
  'membership',
  'stage_approval',
  'run',
  'artifact',
]);

/** Formatos de documento que se pueden adjuntar a un proyecto (ID-196). */
export const DOCUMENT_MEDIA_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/markdown',
  'text/plain',
] as const;

export const DocumentMediaType = z.enum(DOCUMENT_MEDIA_TYPES);

/** Documento adjunto, tal como se lista: sin el archivo ni el texto completo. */
export const ProjectDocument = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  name: NonEmptyText,
  mediaType: DocumentMediaType,
  sizeBytes: z.number().int().min(1),
  /** Caracteres de texto extraído: lo que A1 va a leer. */
  textLength: z.number().int().min(1),
  uploadedBy: UserId,
  uploadedAt: Timestamp,
});

/**
 * Sección del estado que se guarda como artefacto aprobado (ID-95). Los
 * nombres son las claves de `ProjectState`, para que pasar de una al otro no
 * necesite tabla de traducción.
 */
export const ArtifactSection = z.enum([
  'discovery',
  'dataModel',
  'apiSpec',
  'uxSpec',
  'architecture',
  'unitTests',
  'documents',
]);

/**
 * Versión vigente y aprobada de una sección del proyecto.
 *
 * El estado de trabajo vive en el checkpointer, atado a una corrida; esto es
 * lo que sobrevive a la corrida y lo que la app muestra y edita. `version`
 * crece con cada cambio y es la que usa el bloqueo optimista de la edición
 * (ID-148); el historial de versiones es otra tabla, no esta.
 */
export const ProjectArtifact = z.object({
  projectId: z.uuid(),
  section: ArtifactSection,
  content: z.unknown(),
  version: z.number().int().min(1),
  /** Agente que lo produjo. Sigue siéndolo aunque una persona lo editara. */
  producedBy: NonEmptyText,
  runId: z.uuid(),
  approvedBy: UserId,
  approvedAt: Timestamp,
  editedByHuman: z.boolean(),
  editedBy: UserId.nullable(),
  updatedAt: Timestamp,
});

export const AuditEntry = z.object({
  id: z.string(),
  at: Timestamp,
  /** `null` solo para acciones del propio sistema. */
  actorId: UserId.nullable().default(null),
  action: NonEmptyText,
  entityType: AuditEntityType,
  entityId: z.string().nullable().default(null),
  projectId: z.uuid().nullable().default(null),
  detail: z.record(z.string(), z.unknown()).default({}),
});

export type PlatformUser = z.infer<typeof PlatformUser>;
export type ProjectSummary = z.infer<typeof ProjectSummary>;
export type Membership = z.infer<typeof Membership>;
export type MemberWithUser = z.infer<typeof MemberWithUser>;
export type StageDecision = z.infer<typeof StageDecision>;
export type AuditEntry = z.infer<typeof AuditEntry>;
export type AuditEntityType = z.infer<typeof AuditEntityType>;
export type ArtifactSection = z.infer<typeof ArtifactSection>;
export type DocumentMediaType = z.infer<typeof DocumentMediaType>;
export type ProjectDocument = z.infer<typeof ProjectDocument>;
export type ProjectArtifact = z.infer<typeof ProjectArtifact>;
