import { Router } from 'express';
import { ContinueRunCommand } from '@idealize/schemas';
import { parseBody } from '../body.js';
import { unauthorized, unavailable } from '../errors.js';
import { CONTINUATION_HEADER, isValidContinuation } from '../runs/continuation.js';
import type { RunDeps } from '../runs/ports.js';

/**
 * Rutas que la API se llama a sí misma, sin sesión de persona: las autentica
 * una firma con el secreto de sesión.
 *
 * `POST /internos/corridas/continuar` recibe el paso siguiente de una corrida
 * que se procesa de a un paso por ejecución (Vercel). Llega a una ejecución
 * nueva de la función, con su propio tope de duración, y se procesa después
 * de responder.
 */
export function internalRoutes(sessionSecret: string, runs: RunDeps | undefined): Router {
  const router = Router();

  router.post('/corridas/continuar', async (req, res) => {
    if (runs === undefined) {
      throw unavailable(
        'La ejecución de etapas no está configurada en este entorno.',
        'EJECUCION_NO_DISPONIBLE',
      );
    }
    const command = parseBody(ContinueRunCommand, req.body);
    if (!isValidContinuation(sessionSecret, command.runId, req.header(CONTINUATION_HEADER))) {
      throw unauthorized('Firma de continuación inválida.');
    }
    await runs.queue.send(command);
    res.status(202).json({ runId: command.runId });
  });

  return router;
}
