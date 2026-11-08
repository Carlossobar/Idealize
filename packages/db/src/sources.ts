import { randomUUID } from 'node:crypto';
import type {
  ProjectLink,
  ProjectSource,
  SourceBrief,
  SourceBriefContent,
} from '@idealize/schemas';
import type { Pool } from 'pg';
import { recordAudit } from './audit.js';
import { DuplicateError, esViolacionDeUnicidad } from './errors.js';
import { inTransaction } from './pool.js';

interface LinkRow {
  id: string;
  project_id: string;
  url: string;
  title: string;
  description: string | null;
  text_length: number;
  added_by: string;
  added_at: Date;
}

// Igual que los documentos: un listado no mueve el texto completo.
const CAMPOS_ENLACE = `id, project_id, url, title, description, length(extracted_text) AS text_length,
                       added_by, added_at`;

const aEnlace = (fila: LinkRow): ProjectLink => ({
  id: fila.id,
  projectId: fila.project_id,
  url: fila.url,
  title: fila.title,
  description: fila.description,
  textLength: fila.text_length,
  addedBy: fila.added_by,
  addedAt: fila.added_at.toISOString(),
});

export interface AddLinkInput {
  projectId: string;
  url: string;
  title: string;
  description: string | null;
  /** Texto ya leído de la página. Esta capa no sabe descargar nada. */
  extractedText: string;
  addedBy: string;
}

/** Agrega un enlace. `DuplicateError` si el proyecto ya tiene esa URL. */
export async function addLink(pool: Pool, input: AddLinkInput): Promise<ProjectLink> {
  const id = randomUUID();
  try {
    return await inTransaction(pool, async (cliente) => {
      const { rows } = await cliente.query<LinkRow>(
        `INSERT INTO project_links (id, project_id, url, title, description, extracted_text, added_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${CAMPOS_ENLACE}`,
        [
          id,
          input.projectId,
          input.url,
          input.title,
          input.description,
          input.extractedText,
          input.addedBy,
        ],
      );
      await recordAudit(cliente, {
        actorId: input.addedBy,
        action: 'link.added',
        entityType: 'project',
        entityId: input.projectId,
        projectId: input.projectId,
        detail: { linkId: id, url: input.url },
      });
      return aEnlace(rows[0]!);
    });
  } catch (error) {
    if (esViolacionDeUnicidad(error)) throw new DuplicateError('un enlace con esa URL', input.url);
    throw error;
  }
}

export async function listLinks(pool: Pool, projectId: string): Promise<ProjectLink[]> {
  const { rows } = await pool.query<LinkRow>(
    `SELECT ${CAMPOS_ENLACE} FROM project_links WHERE project_id = $1 ORDER BY added_at`,
    [projectId],
  );
  return rows.map(aEnlace);
}

/** Borra un enlace. `false` si no existe en ese proyecto. */
export async function deleteLink(
  pool: Pool,
  input: { projectId: string; linkId: string; actorId: string },
): Promise<boolean> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<{ url: string }>(
      `DELETE FROM project_links WHERE id = $1 AND project_id = $2 RETURNING url`,
      [input.linkId, input.projectId],
    );
    if (rows[0] === undefined) return false;
    await recordAudit(cliente, {
      actorId: input.actorId,
      action: 'link.deleted',
      entityType: 'project',
      entityId: input.projectId,
      projectId: input.projectId,
      detail: { linkId: input.linkId, url: rows[0].url },
    });
    return true;
  });
}

interface SourceRow {
  kind: 'document' | 'link';
  id: string;
  name: string;
  url: string | null;
  added_at: Date;
  text?: string;
}

/**
 * Documentos y enlaces del proyecto, numerados por orden de llegada. Es la
 * numeración con la que se citan: `[1]` es la primera fuente que se cargó.
 */
export async function listSources(pool: Pool, projectId: string): Promise<ProjectSource[]> {
  return (await consultarFuentes(pool, projectId, false)).map(({ text: _texto, ...fuente }) => fuente);
}

/** Igual que `listSources`, con el texto de cada una: para el brief y las corridas. */
export async function sourceTextsFor(
  pool: Pool,
  projectId: string,
): Promise<(ProjectSource & { text: string })[]> {
  return (await consultarFuentes(pool, projectId, true)) as (ProjectSource & { text: string })[];
}

async function consultarFuentes(
  pool: Pool,
  projectId: string,
  conTexto: boolean,
): Promise<(ProjectSource & { text?: string })[]> {
  const texto = conTexto ? ', extracted_text AS text' : '';
  const { rows } = await pool.query<SourceRow>(
    `SELECT * FROM (
        SELECT 'document' AS kind, id, name, NULL::text AS url, uploaded_at AS added_at${texto}
          FROM project_documents WHERE project_id = $1
        UNION ALL
        SELECT 'link' AS kind, id, title AS name, url, added_at${texto}
          FROM project_links WHERE project_id = $1
      ) fuentes
      ORDER BY added_at, id`,
    [projectId],
  );
  return rows.map((fila, i) => ({
    n: i + 1,
    kind: fila.kind,
    id: fila.id,
    name: fila.name,
    url: fila.url,
    addedAt: fila.added_at.toISOString(),
    ...(conTexto ? { text: fila.text ?? '' } : {}),
  }));
}

interface BriefRow {
  project_id: string;
  content: SourceBriefContent;
  sources: ProjectSource[];
  version: number;
  generated_by: string;
  generated_at: Date;
}

const aBrief = (fila: BriefRow): SourceBrief => ({
  projectId: fila.project_id,
  content: fila.content,
  sources: fila.sources,
  version: fila.version,
  generatedBy: fila.generated_by,
  generatedAt: fila.generated_at.toISOString(),
});

export async function findSourceBrief(pool: Pool, projectId: string): Promise<SourceBrief | null> {
  const { rows } = await pool.query<BriefRow>(
    `SELECT project_id, content, sources, version, generated_by, generated_at
       FROM source_briefs WHERE project_id = $1`,
    [projectId],
  );
  return rows[0] ? aBrief(rows[0]) : null;
}

/** Guarda el brief nuevo. Cada vez que se regenera, sube la versión. */
export async function saveSourceBrief(
  pool: Pool,
  input: {
    projectId: string;
    content: SourceBriefContent;
    sources: ProjectSource[];
    generatedBy: string;
  },
): Promise<SourceBrief> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<BriefRow>(
      `INSERT INTO source_briefs (project_id, content, sources, generated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (project_id) DO UPDATE
         SET content = EXCLUDED.content,
             sources = EXCLUDED.sources,
             version = source_briefs.version + 1,
             generated_by = EXCLUDED.generated_by,
             generated_at = now()
       RETURNING project_id, content, sources, version, generated_by, generated_at`,
      [
        input.projectId,
        JSON.stringify(input.content),
        JSON.stringify(input.sources),
        input.generatedBy,
      ],
    );
    await recordAudit(cliente, {
      actorId: input.generatedBy,
      action: 'source-brief.generated',
      entityType: 'project',
      entityId: input.projectId,
      projectId: input.projectId,
      detail: { version: rows[0]!.version, sources: input.sources.length },
    });
    return aBrief(rows[0]!);
  });
}
