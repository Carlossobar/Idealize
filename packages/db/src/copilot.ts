import { randomUUID } from 'node:crypto';
import type { CopilotMessage, CopilotSuggestion, StageId } from '@idealize/schemas';
import type { Pool } from 'pg';
import { recordAudit } from './audit.js';
import { inTransaction } from './pool.js';

interface CopilotRow {
  id: string;
  project_id: string;
  author_id: string | null;
  role: 'user' | 'assistant';
  stage: StageId | null;
  content: string;
  suggestion: CopilotSuggestion | null;
  follow_ups: string[];
  created_at: Date;
}

const CAMPOS = `id, project_id, author_id, role, stage, content, suggestion, follow_ups, created_at`;

const aMensaje = (fila: CopilotRow): CopilotMessage => ({
  id: fila.id,
  projectId: fila.project_id,
  role: fila.role,
  stage: fila.stage,
  content: fila.content,
  suggestion: fila.suggestion,
  followUps: fila.follow_ups,
  authorId: fila.author_id,
  createdAt: fila.created_at.toISOString(),
});

export interface InsertCopilotMessageInput {
  projectId: string;
  role: 'user' | 'assistant';
  /** Quién preguntó. Null en las respuestas del copiloto. */
  authorId: string | null;
  stage: StageId | null;
  content: string;
  suggestion?: CopilotSuggestion | null;
  followUps?: string[];
}

/**
 * Guarda un mensaje de la conversación. Las preguntas quedan en la bitácora
 * —quién preguntó y sobre qué etapa, no el texto—: es lo que permite saber
 * cuánto se usa el copiloto sin copiar la conversación a otra tabla.
 */
export async function insertCopilotMessage(
  pool: Pool,
  input: InsertCopilotMessageInput,
): Promise<CopilotMessage> {
  const id = randomUUID();
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<CopilotRow>(
      `INSERT INTO copilot_messages
         (id, project_id, author_id, role, stage, content, suggestion, follow_ups)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${CAMPOS}`,
      [
        id,
        input.projectId,
        input.authorId,
        input.role,
        input.stage,
        input.content,
        input.suggestion ? JSON.stringify(input.suggestion) : null,
        JSON.stringify(input.followUps ?? []),
      ],
    );

    if (input.role === 'user') {
      await recordAudit(cliente, {
        actorId: input.authorId,
        action: 'copilot.asked',
        entityType: 'project',
        entityId: input.projectId,
        projectId: input.projectId,
        detail: { messageId: id, stage: input.stage },
      });
    }

    return aMensaje(rows[0]!);
  });
}

/**
 * Últimos mensajes del proyecto, en orden cronológico. Se toman los más
 * recientes y se devuelven de más antiguo a más nuevo, que es como se leen.
 */
export async function listCopilotMessages(
  pool: Pool,
  projectId: string,
  limit = 100,
): Promise<CopilotMessage[]> {
  const { rows } = await pool.query<CopilotRow>(
    `SELECT ${CAMPOS} FROM (
       SELECT ${CAMPOS} FROM copilot_messages
        WHERE project_id = $1
        ORDER BY created_at DESC, role ASC
        LIMIT $2
     ) recientes
     ORDER BY created_at, role DESC`,
    [projectId, limit],
  );
  return rows.map(aMensaje);
}
