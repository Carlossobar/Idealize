import { randomUUID } from 'node:crypto';
import type { DocumentMediaType, ProjectDocument } from '@idealize/schemas';
import type { Pool } from 'pg';
import { recordAudit } from './audit.js';
import { inTransaction } from './pool.js';

interface DocumentRow {
  id: string;
  project_id: string;
  name: string;
  media_type: DocumentMediaType;
  size_bytes: number;
  text_length: number;
  uploaded_by: string;
  uploaded_at: Date;
}

// Nunca se lista el contenido: un listado no tiene por qué mover megabytes.
const CAMPOS = `id, project_id, name, media_type, size_bytes, length(extracted_text) AS text_length,
                uploaded_by, uploaded_at`;

const aDocumento = (fila: DocumentRow): ProjectDocument => ({
  id: fila.id,
  projectId: fila.project_id,
  name: fila.name,
  mediaType: fila.media_type,
  sizeBytes: fila.size_bytes,
  textLength: fila.text_length,
  uploadedBy: fila.uploaded_by,
  uploadedAt: fila.uploaded_at.toISOString(),
});

export interface AddDocumentInput {
  projectId: string;
  name: string;
  mediaType: DocumentMediaType;
  content: Buffer;
  /** Texto ya extraído. Esta capa no sabe leer un PDF. */
  extractedText: string;
  uploadedBy: string;
}

export async function addDocument(pool: Pool, input: AddDocumentInput): Promise<ProjectDocument> {
  const id = randomUUID();
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<DocumentRow>(
      `INSERT INTO project_documents
         (id, project_id, name, media_type, size_bytes, content, extracted_text, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${CAMPOS}`,
      [
        id,
        input.projectId,
        input.name,
        input.mediaType,
        input.content.length,
        input.content,
        input.extractedText,
        input.uploadedBy,
      ],
    );

    await recordAudit(cliente, {
      actorId: input.uploadedBy,
      action: 'document.added',
      entityType: 'project',
      entityId: input.projectId,
      projectId: input.projectId,
      detail: { documentId: id, name: input.name, sizeBytes: input.content.length },
    });

    return aDocumento(rows[0]!);
  });
}

export async function listDocuments(pool: Pool, projectId: string): Promise<ProjectDocument[]> {
  const { rows } = await pool.query<DocumentRow>(
    `SELECT ${CAMPOS} FROM project_documents WHERE project_id = $1 ORDER BY uploaded_at`,
    [projectId],
  );
  return rows.map(aDocumento);
}

/**
 * Borra un documento del proyecto. Devuelve `false` si no existe **en ese
 * proyecto**: un id de otro proyecto es tan inexistente como uno inventado.
 */
export async function deleteDocument(
  pool: Pool,
  input: { projectId: string; documentId: string; actorId: string },
): Promise<boolean> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<{ name: string }>(
      `DELETE FROM project_documents WHERE id = $1 AND project_id = $2 RETURNING name`,
      [input.documentId, input.projectId],
    );
    if (rows[0] === undefined) return false;

    await recordAudit(cliente, {
      actorId: input.actorId,
      action: 'document.deleted',
      entityType: 'project',
      entityId: input.projectId,
      projectId: input.projectId,
      detail: { documentId: input.documentId, name: rows[0].name },
    });
    return true;
  });
}

/** Nombre y texto de cada documento, para el estado inicial de una corrida. */
export async function documentTextsFor(
  pool: Pool,
  projectId: string,
): Promise<{ name: string; text: string }[]> {
  const { rows } = await pool.query<{ name: string; extracted_text: string }>(
    `SELECT name, extracted_text FROM project_documents WHERE project_id = $1 ORDER BY uploaded_at`,
    [projectId],
  );
  return rows.map((fila) => ({ name: fila.name, text: fila.extracted_text }));
}
