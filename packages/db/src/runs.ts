import { randomUUID } from 'node:crypto';
import type { RunStatus, RunSummary } from '@idealize/schemas';
import type { Pool } from 'pg';
import { insertStageDecision, type RecordDecisionInput } from './approvals.js';
import { recordAudit } from './audit.js';
import { DuplicateError, esViolacionDeUnicidad } from './errors.js';
import { inTransaction } from './pool.js';

interface RunRow {
  id: string;
  project_id: string;
  status: RunStatus;
  started_by: string;
  created_at: Date;
  updated_at: Date;
}

const CAMPOS = 'id, project_id, status, started_by, created_at, updated_at';

const aCorrida = (fila: RunRow): RunSummary => ({
  id: fila.id,
  projectId: fila.project_id,
  status: fila.status,
  startedBy: fila.started_by,
  createdAt: fila.created_at.toISOString(),
  updatedAt: fila.updated_at.toISOString(),
});

/**
 * Publica el comando en la cola. Se llama **dentro** de la transacción: si la
 * cola falla, la corrida no queda registrada como encolada sin que nadie la
 * vaya a tomar. El caso inverso —la cola aceptó y el commit falló— lo cubre el
 * worker, que ignora comandos de corridas que no estén en `queued`.
 */
export type Enqueue = (runId: string) => Promise<void>;

export interface StartRunInput {
  projectId: string;
  startedBy: string;
  enqueue: Enqueue;
}

/**
 * Crea una corrida en `queued` y la encola.
 *
 * Falla con `DuplicateError` si el proyecto ya tiene una corrida viva: el
 * índice único parcial de la migración es quien lo garantiza, no una consulta
 * previa que otra petición concurrente podría adelantar.
 */
export async function startRun(pool: Pool, input: StartRunInput): Promise<RunSummary> {
  const id = randomUUID();

  try {
    return await inTransaction(pool, async (cliente) => {
      const { rows } = await cliente.query<RunRow>(
        `INSERT INTO runs (id, project_id, started_by) VALUES ($1, $2, $3) RETURNING ${CAMPOS}`,
        [id, input.projectId, input.startedBy],
      );

      await recordAudit(cliente, {
        actorId: input.startedBy,
        action: 'run.started',
        entityType: 'run',
        entityId: id,
        projectId: input.projectId,
      });

      await input.enqueue(id);
      return aCorrida(rows[0]!);
    });
  } catch (error) {
    if (esViolacionDeUnicidad(error)) {
      throw new DuplicateError('una corrida en curso para este proyecto', input.projectId);
    }
    throw error;
  }
}

/** Corrida de un proyecto. Un id de otro proyecto da `null`, igual que uno inventado. */
export async function findRun(
  pool: Pool,
  projectId: string,
  runId: string,
): Promise<RunSummary | null> {
  const { rows } = await pool.query<RunRow>(
    `SELECT ${CAMPOS} FROM runs WHERE id = $1 AND project_id = $2`,
    [runId, projectId],
  );
  return rows[0] ? aCorrida(rows[0]) : null;
}

export async function listRuns(pool: Pool, projectId: string): Promise<RunSummary[]> {
  const { rows } = await pool.query<RunRow>(
    `SELECT ${CAMPOS} FROM runs WHERE project_id = $1 ORDER BY created_at DESC`,
    [projectId],
  );
  return rows.map(aCorrida);
}

/**
 * Para el worker: toma una corrida encolada y la pasa a `running`.
 *
 * Devuelve `null` si la corrida no estaba en `queued`, y el comando se
 * descarta. Cubre tres casos que la cola produce: un mensaje entregado dos
 * veces, dos workers tomando el mismo, y un comando cuya transacción en la API
 * falló después de encolar (ver `Enqueue`).
 */
export async function claimRun(pool: Pool, runId: string): Promise<RunSummary | null> {
  const { rows } = await pool.query<RunRow>(
    `UPDATE runs SET status = 'running' WHERE id = $1 AND status = 'queued' RETURNING ${CAMPOS}`,
    [runId],
  );
  return rows[0] ? aCorrida(rows[0]) : null;
}

/**
 * Para el worker: devuelve a la cola una corrida que pausó entre dos pasos,
 * para que el paso siguiente lo tome otra ejecución. Solo desde `running`:
 * si entretanto alguien la dio por detenida y la reanudó, no se duplica.
 */
export async function requeueRun(pool: Pool, runId: string): Promise<RunSummary | null> {
  const { rows } = await pool.query<RunRow>(
    `UPDATE runs SET status = 'queued' WHERE id = $1 AND status = 'running' RETURNING ${CAMPOS}`,
    [runId],
  );
  return rows[0] ? aCorrida(rows[0]) : null;
}

export interface RestartStalledRunInput {
  projectId: string;
  runId: string;
  actorId: string;
  /** Sin avance por más de esto, la corrida se da por detenida. */
  stalledAfterMs: number;
  enqueue: Enqueue;
}

/**
 * Devuelve a la cola una corrida detenida: en `running` o `queued` sin avance
 * por más de `stalledAfterMs`, porque la ejecución que la procesaba se cortó.
 * Sigue desde el último paso que quedó en el checkpointer.
 *
 * La condición sobre `updated_at` hace de cerrojo: una corrida que avanza no
 * se puede reanudar, y dos personas que reanudan a la vez no la duplican.
 */
export async function restartStalledRun(
  pool: Pool,
  input: RestartStalledRunInput,
): Promise<RunSummary | null> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<RunRow>(
      `UPDATE runs SET status = 'queued'
        WHERE id = $1 AND project_id = $2 AND status IN ('running', 'queued')
          AND updated_at < now() - make_interval(secs => $3::double precision / 1000)
        RETURNING ${CAMPOS}`,
      [input.runId, input.projectId, input.stalledAfterMs],
    );
    if (rows[0] === undefined) return null;

    await recordAudit(cliente, {
      actorId: input.actorId,
      action: 'run.restarted',
      entityType: 'run',
      entityId: input.runId,
      projectId: input.projectId,
      detail: {},
    });

    await input.enqueue(input.runId);
    return aCorrida(rows[0]);
  });
}

export interface RetryFailedRunInput {
  projectId: string;
  runId: string;
  actorId: string;
  enqueue: Enqueue;
}

/**
 * Devuelve a la cola una corrida fallida para que siga desde su último paso
 * guardado en el checkpointer, en vez de lanzar una nueva que parta de cero.
 *
 * Solo la última corrida del proyecto: reintentar una anterior reviviría una
 * especificación que otra corrida ya reemplazó. Devuelve `null` si la corrida
 * no está fallida o no es la última —incluido el caso de dos personas que
 * reintentan a la vez—, y lanza `DuplicateError` si el proyecto ya tiene otra
 * corrida viva.
 */
export async function retryFailedRun(
  pool: Pool,
  input: RetryFailedRunInput,
): Promise<RunSummary | null> {
  try {
    return await inTransaction(pool, async (cliente) => {
      const { rows } = await cliente.query<RunRow>(
        `UPDATE runs SET status = 'queued'
          WHERE id = $1 AND project_id = $2 AND status = 'failed'
            AND NOT EXISTS (
              SELECT 1 FROM runs posterior
               WHERE posterior.project_id = runs.project_id
                 AND posterior.created_at > runs.created_at
            )
          RETURNING ${CAMPOS}`,
        [input.runId, input.projectId],
      );
      if (rows[0] === undefined) return null;

      await recordAudit(cliente, {
        actorId: input.actorId,
        action: 'run.retried',
        entityType: 'run',
        entityId: input.runId,
        projectId: input.projectId,
        detail: {},
      });

      await input.enqueue(input.runId);
      return aCorrida(rows[0]);
    });
  } catch (error) {
    if (esViolacionDeUnicidad(error)) {
      throw new DuplicateError('una corrida en curso para este proyecto', input.projectId);
    }
    throw error;
  }
}

/** Por qué falló una corrida: el motivo y la etapa en la que estaba. */
export interface RunFailure {
  error: string;
  stage: string | null;
  at: string;
}

/** El último fallo que el worker anotó para la corrida, o `null` si no falló nunca. */
export async function findRunFailure(pool: Pool, runId: string): Promise<RunFailure | null> {
  const { rows } = await pool.query<{ at: Date; detail: Record<string, unknown> }>(
    `SELECT at, detail FROM audit_log
      WHERE entity_type = 'run' AND entity_id = $1 AND action = 'run.failed'
      ORDER BY at DESC, id DESC LIMIT 1`,
    [runId],
  );
  const fila = rows[0];
  if (fila === undefined) return null;
  return {
    error: typeof fila.detail['error'] === 'string' ? fila.detail['error'] : 'Error desconocido',
    stage: typeof fila.detail['stage'] === 'string' ? fila.detail['stage'] : null,
    at: fila.at.toISOString(),
  };
}

/** Para el worker: deja constancia de en qué anda la corrida. */
export async function setRunStatus(
  pool: Pool,
  runId: string,
  status: RunStatus,
): Promise<RunSummary | null> {
  const { rows } = await pool.query<RunRow>(
    `UPDATE runs SET status = $2 WHERE id = $1 RETURNING ${CAMPOS}`,
    [runId, status],
  );
  return rows[0] ? aCorrida(rows[0]) : null;
}

export interface ResumeRunInput {
  projectId: string;
  runId: string;
  actorId: string;
  /** `run.answered`, `run.approved`, … Queda en la bitácora. */
  action: string;
  detail?: Record<string, unknown>;
  /** Decisión de aprobación o rechazo, si el gate la pedía. */
  stageDecision?: Omit<RecordDecisionInput, 'projectId' | 'runId' | 'decidedBy'>;
  enqueue: Enqueue;
}

/**
 * Toma una corrida detenida en un gate y la devuelve a la cola con la
 * decisión humana.
 *
 * La condición `status = 'waiting'` hace de cerrojo: si dos personas aprueban
 * a la vez, solo una encuentra la corrida esperando y la otra recibe `null`.
 * Sin esto, el grafo recibiría dos reanudaciones para un mismo gate.
 */
export async function resumeRun(pool: Pool, input: ResumeRunInput): Promise<RunSummary | null> {
  return inTransaction(pool, async (cliente) => {
    const { rows } = await cliente.query<RunRow>(
      `UPDATE runs SET status = 'queued'
        WHERE id = $1 AND project_id = $2 AND status = 'waiting'
        RETURNING ${CAMPOS}`,
      [input.runId, input.projectId],
    );
    if (rows[0] === undefined) return null;

    if (input.stageDecision) {
      await insertStageDecision(cliente, {
        ...input.stageDecision,
        projectId: input.projectId,
        runId: input.runId,
        decidedBy: input.actorId,
      });
    }

    await recordAudit(cliente, {
      actorId: input.actorId,
      action: input.action,
      entityType: 'run',
      entityId: input.runId,
      projectId: input.projectId,
      detail: input.detail ?? {},
    });

    await input.enqueue(input.runId);
    return aCorrida(rows[0]);
  });
}
