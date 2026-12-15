import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Pool } from '@idealize/db';
import {
  findRun,
  findRunFailure,
  listRuns,
  restartStalledRun,
  resumeRun,
  retryFailedRun,
  startRun,
} from '@idealize/db';
import type { GateRequest, RunProgress } from '@idealize/graph';
import type { GateDecision, RunSummary } from '@idealize/schemas';
import { parseBody } from '../body.js';
import { badRequest, conflict, notFound, unavailable } from '../errors.js';
import { currentUser } from '../middleware/authenticate.js';
import { currentMembership, requireRole } from '../middleware/authorize.js';
import { pathParam } from '../params.js';
import type { RunDeps } from '../runs/ports.js';

const Respuestas = z.object({
  /** Respuesta por id de pregunta bloqueante. */
  answers: z
    .record(z.string(), z.string().trim().min(1))
    .refine((answers) => Object.keys(answers).length > 0, 'Responde al menos una pregunta.'),
});

const Decision = z.discriminatedUnion('decision', [
  z.object({
    decision: z.literal('approve'),
    comment: z.string().trim().min(1).optional(),
    /** Contenido de la etapa editado a mano antes de aprobar. */
    edited: z.unknown().optional(),
  }),
  z.object({
    decision: z.literal('reject'),
    /** Sin motivo no hay qué corregir: el especialista los recibe como feedback. */
    notes: z.array(z.string().trim().min(1)).min(1),
  }),
]);

/**
 * Sin avance por más de esto, una corrida en proceso se da por detenida. Es
 * más que el tope de una ejecución en Vercel (300 s): una que todavía corre
 * nunca llega a parecer detenida.
 */
export const RUN_STALLED_AFTER_MS = 6 * 60_000;

/** Una corrida en proceso que no avanza hace rato: la ejecución que la tenía se cortó. */
function detenida(corrida: RunSummary, ahora = Date.now()): boolean {
  return (
    (corrida.status === 'running' || corrida.status === 'queued') &&
    ahora - new Date(corrida.updatedAt).getTime() > RUN_STALLED_AFTER_MS
  );
}

/**
 * Ejecución de etapas (ID-174): lanzar una corrida, ver qué espera y
 * responderle.
 *
 * La API nunca ejecuta el grafo. Encola un comando y el worker lo corre; lo que
 * el gate espera se lee del checkpointer. Así una petición HTTP no queda
 * colgada mientras un agente piensa.
 *
 * Quién decide en un gate sale siempre de la sesión: el `by` de la decisión
 * que llega al grafo no es un campo que el cliente pueda elegir.
 */
export function runRoutes(pool: Pool, deps: RunDeps | undefined): Router {
  const router = Router();

  const ejecucion = (): RunDeps => {
    if (deps === undefined) {
      throw unavailable(
        'La ejecución de etapas no está configurada en este entorno.',
        'EJECUCION_NO_DISPONIBLE',
      );
    }
    return deps;
  };

  /** Corrida de la ruta, dentro del proyecto ya autorizado. */
  const corridaDe = async (req: Request): Promise<RunSummary> => {
    const corrida = await findRun(
      pool,
      currentMembership(req).projectId,
      pathParam(req, 'corridaId'),
    );
    if (corrida === null) throw notFound();
    return corrida;
  };

  /** Lo que espera el gate. Solo una corrida detenida en un gate espera algo. */
  const pendiente = async (corrida: RunSummary): Promise<GateRequest | null> =>
    corrida.status === 'waiting' ? ejecucion().readPendingGate(corrida.id) : null;

  /**
   * En qué paso van los agentes. También en cola: procesada de a un paso,
   * una corrida vuelve a la cola entre paso y paso, y su progreso sigue ahí.
   */
  const progreso = async (corrida: RunSummary): Promise<RunProgress | null> =>
    corrida.status === 'running' || corrida.status === 'queued'
      ? ((await deps?.readProgress?.(corrida.id)) ?? null)
      : null;

  /**
   * Devuelve la corrida a la cola con la decisión. Si entremedio otra persona
   * ya decidió, `resumeRun` no la encuentra esperando y se responde 409.
   */
  const reanudar = async (
    req: Request,
    corrida: RunSummary,
    decision: GateDecision,
    extra: Pick<Parameters<typeof resumeRun>[1], 'action' | 'detail' | 'stageDecision'>,
  ): Promise<RunSummary> => {
    const { queue } = ejecucion();
    const reanudada = await resumeRun(pool, {
      projectId: corrida.projectId,
      runId: corrida.id,
      actorId: currentUser(req).sub,
      ...extra,
      enqueue: (runId) =>
        queue.send({ type: 'resume', runId, projectId: corrida.projectId, decision }),
    });
    if (reanudada === null) {
      throw conflict('Otra persona ya respondió a este gate.', 'GATE_YA_DECIDIDO');
    }
    return reanudada;
  };

  router.post('/:proyectoId/corridas', requireRole(pool, 'editor'), async (req, res) => {
    const { queue } = ejecucion();
    const { projectId } = currentMembership(req);

    const corrida = await startRun(pool, {
      projectId,
      startedBy: currentUser(req).sub,
      enqueue: (runId) => queue.send({ type: 'start', runId, projectId }),
    });
    res.status(202).json(corrida);
  });

  router.get('/:proyectoId/corridas', requireRole(pool, 'viewer'), async (req, res) => {
    res.json({ runs: await listRuns(pool, currentMembership(req).projectId) });
  });

  router.get('/:proyectoId/corridas/:corridaId', requireRole(pool, 'viewer'), async (req, res) => {
    const corrida = await corridaDe(req);
    const [pending, progress, failure, questions] = await Promise.all([
      pendiente(corrida),
      progreso(corrida),
      corrida.status === 'failed' ? findRunFailure(pool, corrida.id) : Promise.resolve(null),
      deps?.readQuestions?.(corrida.id) ?? Promise.resolve([]),
    ]);
    res.json({ ...corrida, pending, progress, stalled: detenida(corrida), failure, questions });
  });

  /**
   * Reanuda una corrida desde su último paso guardado, sin repetir las etapas
   * que ya pasaron. Sirve para dos casos:
   *
   * - detenida: la ejecución que la procesaba se cortó —en Vercel, por el
   *   tope de duración— y nadie más la va a tomar;
   * - fallida: un agente o el proveedor falló a mitad de una etapa. Reintenta
   *   solo el paso que falló, con todo lo aprobado intacto.
   */
  router.post(
    '/:proyectoId/corridas/:corridaId/reanudacion',
    requireRole(pool, 'editor'),
    async (req, res) => {
      const { queue } = ejecucion();
      const corrida = await corridaDe(req);
      const base = {
        projectId: corrida.projectId,
        runId: corrida.id,
        actorId: currentUser(req).sub,
        enqueue: (runId: string) =>
          queue.send({ type: 'continue', runId, projectId: corrida.projectId }),
      };

      if (corrida.status === 'failed') {
        const reintentada = await retryFailedRun(pool, base);
        if (reintentada === null) {
          throw conflict(
            'Solo se puede reintentar la última corrida del proyecto, y solo si falló.',
            'CORRIDA_NO_REINTENTABLE',
          );
        }
        res.status(202).json(reintentada);
        return;
      }

      const reanudada = await restartStalledRun(pool, {
        ...base,
        stalledAfterMs: RUN_STALLED_AFTER_MS,
      });
      if (reanudada === null) {
        throw conflict(
          'La corrida no está detenida: sigue avanzando o ya terminó.',
          'CORRIDA_NO_DETENIDA',
        );
      }
      res.status(202).json(reanudada);
    },
  );

  router.post(
    '/:proyectoId/corridas/:corridaId/respuestas',
    requireRole(pool, 'editor'),
    async (req, res) => {
      const { answers } = parseBody(Respuestas, req.body);
      const corrida = await corridaDe(req);
      const gate = await pendiente(corrida);

      if (gate?.type !== 'answer-blockers') {
        throw conflict('Esta corrida no está esperando respuestas.', 'GATE_NO_ESPERA_ESTO');
      }

      const esperadas = new Set(gate.questions.map((pregunta) => pregunta.id));
      const desconocidas = Object.keys(answers).filter((id) => !esperadas.has(id));
      if (desconocidas.length > 0) {
        throw badRequest(`El gate no hizo estas preguntas: ${desconocidas.join(', ')}.`);
      }

      const reanudada = await reanudar(
        req,
        corrida,
        { type: 'answers', by: currentUser(req).sub, answers },
        { action: 'run.answered', detail: { stage: gate.stage, questions: Object.keys(answers) } },
      );
      res.status(202).json(reanudada);
    },
  );

  router.post(
    '/:proyectoId/corridas/:corridaId/aprobacion',
    requireRole(pool, 'editor'),
    async (req, res) => {
      const datos = parseBody(Decision, req.body);
      const corrida = await corridaDe(req);
      const gate = await pendiente(corrida);

      if (gate?.type !== 'approve-stage') {
        throw conflict('Esta corrida no está esperando una aprobación.', 'GATE_NO_ESPERA_ESTO');
      }

      const by = currentUser(req).sub;
      const reanudada =
        datos.decision === 'approve'
          ? await reanudar(
              req,
              corrida,
              {
                type: 'approve',
                by,
                ...(datos.comment !== undefined ? { comment: datos.comment } : {}),
                ...(datos.edited !== undefined ? { edited: datos.edited } : {}),
              },
              {
                action: 'run.approved',
                detail: { stage: gate.stage, edited: datos.edited !== undefined },
                stageDecision: {
                  stage: gate.stage,
                  decision: 'approved',
                  comment: datos.comment ?? null,
                },
              },
            )
          : await reanudar(
              req,
              corrida,
              { type: 'reject', by, notes: datos.notes },
              {
                action: 'run.rejected',
                detail: { stage: gate.stage },
                stageDecision: {
                  stage: gate.stage,
                  decision: 'rejected',
                  rejectionNotes: datos.notes,
                },
              },
            );
      res.status(202).json(reanudada);
    },
  );

  return router;
}
