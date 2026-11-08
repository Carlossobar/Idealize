import { Router } from 'express';
import type { Pool } from '@idealize/db';
import {
  findProjectById,
  findSourceBrief,
  insertCopilotMessage,
  listArtifacts,
  listCopilotMessages,
  listDocuments,
  listRuns,
  listSources,
} from '@idealize/db';
import type { Copilot } from '@idealize/agents';
import { MAX_HISTORY_TURNS } from '@idealize/agents';
import { CopilotAsk, type CopilotInput, type StageId } from '@idealize/schemas';
import { parseBody } from '../body.js';
import { HttpError, notFound, unavailable } from '../errors.js';
import { currentUser } from '../middleware/authenticate.js';
import { currentMembership, requireRole } from '../middleware/authorize.js';
import type { RunDeps } from '../runs/ports.js';

export interface CopilotDeps {
  copilot: Copilot;
  /** Para leer la propuesta que espera en el gate. Sin ella, el copiloto solo ve lo aprobado. */
  readPendingGate?: RunDeps['readPendingGate'];
}

/**
 * Copiloto del proyecto (C1): una conversación compartida por el equipo.
 *
 * Cualquier miembro puede preguntar, incluido quien solo lee: preguntar no
 * cambia nada. Las sugerencias tampoco se aplican acá; devolver una etapa al
 * agente sigue siendo la decisión de un editor en el gate.
 */
export function copilotRoutes(pool: Pool, deps: CopilotDeps | undefined): Router {
  const router = Router();

  router.get('/:proyectoId/copiloto', requireRole(pool, 'viewer'), async (req, res) => {
    res.json({ messages: await listCopilotMessages(pool, currentMembership(req).projectId) });
  });

  router.post('/:proyectoId/copiloto', requireRole(pool, 'viewer'), async (req, res) => {
    if (deps === undefined) {
      throw unavailable(
        'El copiloto no está configurado en este entorno.',
        'COPILOTO_NO_CONFIGURADO',
      );
    }
    const { message, stage } = parseBody(CopilotAsk, req.body);
    const { projectId } = currentMembership(req);

    const proyecto = await findProjectById(pool, projectId);
    if (proyecto === null) throw notFound();

    // El historial se lee antes de guardar la pregunta: la pregunta va aparte,
    // como lo que hay que responder, y no como un turno más.
    const [historial, artefactos, documentos, propuesta, fuentes, brief] = await Promise.all([
      listCopilotMessages(pool, projectId, MAX_HISTORY_TURNS),
      listArtifacts(pool, projectId),
      listDocuments(pool, projectId),
      propuestaEnRevision(pool, projectId, deps.readPendingGate),
      listSources(pool, projectId),
      findSourceBrief(pool, projectId),
    ]);

    const pregunta = await insertCopilotMessage(pool, {
      projectId,
      role: 'user',
      authorId: currentUser(req).sub,
      stage,
      content: message,
    });

    // Sin etapa elegida, se habla de la que espera revisión: es lo que la
    // persona tiene delante. Una propuesta de otra etapa no se manda, para no
    // mezclar la conversación sobre la API con el modelo de datos en revisión.
    const etapa: StageId | null = stage ?? propuesta?.stage ?? null;
    const entrada: CopilotInput = {
      project: { title: proyecto.title, rawIdea: proyecto.rawIdea },
      documentNames: documentos.map((d) => d.name),
      approved: Object.fromEntries(artefactos.map((a) => [a.section, a.content])),
      stage: etapa,
      candidate: propuesta !== null && propuesta.stage === etapa ? propuesta.candidate : null,
      history: historial.map((m) => ({ role: m.role, content: m.content })),
      // Con brief, se citan las fuentes tal como las numeró el brief: si
      // después se agregó una, sus números siguen siendo los del brief.
      sources: (brief?.sources ?? fuentes).map(({ n, name, url }) => ({ n, name, url })),
      sourceBrief: brief?.content ?? null,
      question: message,
    };

    let respuesta;
    try {
      respuesta = await deps.copilot.ask(entrada);
    } catch (error) {
      // La pregunta ya quedó guardada: el equipo ve que se hizo aunque no
      // haya respuesta, y se puede volver a intentar.
      console.warn(
        'El copiloto no pudo responder:',
        error instanceof Error ? error.message : error,
      );
      throw new HttpError(
        502,
        'El copiloto no pudo responder ahora. Tu pregunta quedó guardada; inténtalo de nuevo en un momento.',
        'COPILOTO_NO_DISPONIBLE',
      );
    }

    const reply = await insertCopilotMessage(pool, {
      projectId,
      role: 'assistant',
      authorId: null,
      stage,
      content: respuesta.answer,
      suggestion: respuesta.suggestion,
      followUps: respuesta.followUps,
    });

    res.status(201).json({ question: pregunta, reply });
  });

  return router;
}

/** Propuesta que espera aprobación en la corrida detenida del proyecto, si la hay. */
async function propuestaEnRevision(
  pool: Pool,
  projectId: string,
  readPendingGate: RunDeps['readPendingGate'] | undefined,
): Promise<{ stage: StageId; candidate: unknown } | null> {
  if (readPendingGate === undefined) return null;
  const detenida = (await listRuns(pool, projectId)).find((c) => c.status === 'waiting');
  if (detenida === undefined) return null;
  const gate = await readPendingGate(detenida.id);
  return gate?.type === 'approve-stage' ? { stage: gate.stage, candidate: gate.candidate } : null;
}
