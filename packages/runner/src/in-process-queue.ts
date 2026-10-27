import type { ContinueRunCommand, RunCommand } from '@idealize/schemas';
import { processRunCommand, type RunOutcome, type RunProcessorDeps } from './process-run.js';

export interface InProcessQueueDeps extends Omit<RunProcessorDeps, 'execution'> {
  /** Una ejecución por corrida, para que cada una tenga su propio libro de costos. */
  executionFor(runId: string): RunProcessorDeps['execution'];
  /** Para registrar qué pasó con cada comando. */
  onOutcome?(command: RunCommand, outcome: RunOutcome): void;
  /**
   * Avisa que hay trabajo en curso después de responder. En Vercel es
   * `waitUntil`: sin él, la función se congela al mandar el 202 y la corrida
   * queda a medias.
   */
  keepAlive?(trabajo: Promise<unknown>): void;
  /** Ver `RunProcessorDeps.stepped`. */
  stepped?: boolean;
  /**
   * Cómo sigue una corrida que pausó entre dos pasos. Por omisión, en esta
   * misma cola. En Vercel, en otra ejecución de la función: si siguiera en
   * esta, compartiría su tope de duración y el modo por pasos no serviría.
   */
  continueRun?(command: ContinueRunCommand): Promise<void>;
  /** Reintentos del reclamo mientras la API todavía no confirma la transacción. */
  claimRetries?: number;
  claimRetryDelayMs?: number;
}

/**
 * Cola de corridas que ejecuta los comandos dentro del mismo proceso de la API.
 *
 * Es para el MVP local y el desarrollo: hace de cola y de worker a la vez, sin
 * Azure Storage Queue. En Azure la reemplaza la cola real que consume el
 * worker (ID-155), que llama a la misma `processRunCommand`.
 *
 * Los comandos se procesan de a uno y en orden. La API encola **dentro** de su
 * transacción, antes del COMMIT, así que el primer intento de reclamar la
 * corrida puede no verla todavía: se reintenta unas pocas veces antes de
 * darlo por descartado. Una cola real tiene ese margen de forma natural.
 */
export class InProcessRunQueue {
  private cadena: Promise<void> = Promise.resolve();

  constructor(private readonly deps: InProcessQueueDeps) {}

  async send(command: RunCommand): Promise<void> {
    this.cadena = this.cadena.then(() => this.procesar(command)).catch(() => undefined);
    this.deps.keepAlive?.(this.cadena);
  }

  /** Espera a que se procesen los comandos encolados hasta ahora. Útil en tests. */
  async drain(): Promise<void> {
    await this.cadena;
  }

  private async procesar(command: RunCommand): Promise<void> {
    const reintentos = this.deps.claimRetries ?? 10;
    const espera = this.deps.claimRetryDelayMs ?? 100;
    const execution = this.deps.executionFor(command.runId);

    let outcome: RunOutcome = { status: 'ignored', reason: 'sin intentar' };
    for (let intento = 0; intento <= reintentos; intento++) {
      await new Promise((resolver) => setTimeout(resolver, intento === 0 ? 0 : espera));
      outcome = await processRunCommand(
        {
          pool: this.deps.pool,
          checkpointer: this.deps.checkpointer,
          execution,
          ...(this.deps.now ? { now: this.deps.now } : {}),
          ...(this.deps.stepped ? { stepped: true } : {}),
        },
        command,
      );
      if (outcome.status !== 'ignored' || outcome.reason !== 'la corrida no estaba en cola') break;
    }
    this.deps.onOutcome?.(command, outcome);

    if (outcome.status === 'continuing') {
      const siguiente = {
        type: 'continue',
        runId: command.runId,
        projectId: command.projectId,
      } as const;
      await (this.deps.continueRun ? this.deps.continueRun(siguiente) : this.send(siguiente));
    }
  }
}
