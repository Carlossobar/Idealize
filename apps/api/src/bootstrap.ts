import { createPool } from '@idealize/db';
import { createApp } from './app.js';
import { entraIdConfig } from './auth/oidc.js';
import { clerkConfig } from './auth/clerk.js';
import { stageExecutionFromEnv } from '@idealize/agents';
import { createCheckpointer, readPendingGate, readRunProgress, readRunQuestions } from '@idealize/graph';
import { InProcessRunQueue } from '@idealize/runner';
import type { Express } from 'express';
import type { Pool } from '@idealize/db';
import type { ContinueRunCommand } from '@idealize/schemas';
import { CONTINUATION_HEADER, signContinuation } from './runs/continuation.js';
import type { RunDeps } from './runs/ports.js';

export interface BootstrapOptions {
  /**
   * Avisa del trabajo que sigue después de responder. En Vercel es
   * `waitUntil`; en un proceso que vive siempre no hace falta.
   */
  keepAlive?(trabajo: Promise<unknown>): void;
  /**
   * URL pública de esta misma API (sin `/api`). Con ella, las corridas se
   * procesan de a un paso por ejecución y cada paso siguiente se pide a
   * `POST /api/internos/corridas/continuar`, que llega a una ejecución nueva.
   * Es para plataformas con tope de duración, como Vercel.
   */
  selfUrl?: string;
}

/** Pide el paso siguiente de una corrida a otra ejecución de esta API. */
function continuarEnOtraEjecucion(selfUrl: string, sessionSecret: string) {
  return async (command: ContinueRunCommand): Promise<void> => {
    const respuesta = await fetch(`${selfUrl}/api/internos/corridas/continuar`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [CONTINUATION_HEADER]: signContinuation(sessionSecret, command.runId),
      },
      body: JSON.stringify(command),
    });
    // Si no llega, la corrida queda en cola y se puede reanudar desde la web.
    if (!respuesta.ok) {
      console.error(
        `Corrida ${command.runId}: el paso siguiente no se pudo pedir (${respuesta.status}).`,
      );
    }
  };
}

/**
 * Arma la API desde el entorno: base, SSO, Clerk, agentes y corridas. Lo usan
 * el servidor de siempre (`server.ts`) y la función de Vercel (`vercel.ts`);
 * todo lo que se prueba sigue viviendo en `createApp`.
 */
export async function bootstrap(
  options: BootstrapOptions = {},
): Promise<{ app: Express; pool: Pool }> {
  const sessionSecret = process.env['SESSION_SECRET'];
  if (sessionSecret === undefined || sessionSecret.length < 32) {
    // Un secreto corto o ausente vuelve falsificable cualquier sesión, así que
    // el proceso no arranca en vez de quedar inseguro en silencio.
    throw new Error('Falta SESSION_SECRET (mínimo 32 caracteres).');
  }

  /**
   * El SSO es opcional en el arranque: si el tenant todavía no permite registrar
   * la aplicación (riesgo declarado de ID-25), la plataforma sigue funcionando
   * con login local y solo las rutas del proveedor responden 503.
   */
  const tenantId = process.env['ENTRA_TENANT_ID'];
  const clientId = process.env['ENTRA_CLIENT_ID'];
  const clientSecret = process.env['ENTRA_CLIENT_SECRET'];
  const redirectUri = process.env['ENTRA_REDIRECT_URI'];

  const oidc =
    tenantId && clientId && clientSecret && redirectUri
      ? entraIdConfig({ tenantId, clientId, clientSecret, redirectUri })
      : undefined;

  if (oidc === undefined) {
    console.warn('SSO deshabilitado: faltan las variables ENTRA_*. El login local sigue activo.');
  }

  /**
   * Clerk (ID-195) también es opcional: sin su Frontend API y los orígenes
   * autorizados, `POST /auth/clerk` responde 503 y el resto sigue igual. Los
   * orígenes son los de la app web, separados por comas.
   */
  const clerkFrontendApiUrl = process.env['CLERK_FRONTEND_API_URL'];
  const clerkAuthorizedParties = (process.env['CLERK_AUTHORIZED_PARTIES'] ?? '')
    .split(',')
    .map((origen) => origen.trim())
    .filter((origen) => origen !== '');

  const clerk =
    clerkFrontendApiUrl && clerkAuthorizedParties.length > 0
      ? clerkConfig({
          frontendApiUrl: clerkFrontendApiUrl,
          authorizedParties: clerkAuthorizedParties,
        })
      : undefined;

  if (clerk === undefined) {
    console.warn('Clerk deshabilitado: faltan CLERK_FRONTEND_API_URL o CLERK_AUTHORIZED_PARTIES.');
  }

  const clerkWebhookSecret = process.env['CLERK_WEBHOOK_SECRET'] || undefined;
  if (clerk !== undefined && clerkWebhookSecret === undefined) {
    console.warn('Webhooks de Clerk deshabilitados: falta CLERK_WEBHOOK_SECRET.');
  }

  const pool = createPool();

  /**
   * Ejecución de etapas. Con `RUN_QUEUE=external` la API solo encola y las
   * corridas las procesa el worker (ID-155) desde Azure Storage Queue, que
   * todavía no existe; mientras tanto, y siempre en local, las procesa una cola
   * dentro de este mismo proceso con la misma `processRunCommand`.
   *
   * Los agentes responden con Claude si hay `ANTHROPIC_API_KEY` (o Foundry con
   * `LLM_PROVIDER=foundry`) y con el golden set si no: el MVP corre recién
   * clonado, sin credenciales ni gasto.
   */
  const ejecucion = stageExecutionFromEnv();
  const checkpointer = await createCheckpointer();
  const runs: RunDeps | undefined =
    process.env['RUN_QUEUE'] === 'external'
      ? undefined
      : {
          queue: new InProcessRunQueue({
            pool,
            checkpointer,
            executionFor: ejecucion.forRun,
            ...(options.keepAlive ? { keepAlive: options.keepAlive } : {}),
            ...(options.selfUrl
              ? {
                  stepped: true,
                  continueRun: continuarEnOtraEjecucion(options.selfUrl, sessionSecret),
                }
              : {}),
            onOutcome: (command, outcome) => {
              const detalle = outcome.status === 'failed' ? `: ${outcome.error}` : '';
              console.log(
                `Corrida ${command.runId} (${command.type}) → ${outcome.status}${detalle}`,
              );
            },
          }),
          readPendingGate: (runId) => readPendingGate(checkpointer, runId),
          readProgress: (runId) => readRunProgress(checkpointer, runId),
          readQuestions: (runId) => readRunQuestions(checkpointer, runId),
        };

  if (runs === undefined) {
    console.warn(
      'Ejecución de etapas deshabilitada: RUN_QUEUE=external y el worker todavía no existe (ID-155).',
    );
  } else {
    console.log(
      `Corridas en este proceso; agentes en modo ${ejecucion.mode}${ejecucion.mode === 'demo' ? ' (golden set, sin llave de API)' : ''}.`,
    );
  }

  const clerkPublishableKey = process.env['CLERK_PUBLISHABLE_KEY'] || undefined;
  const postLoginRedirect = process.env['WEB_POST_LOGIN_URL'] || undefined;

  const app = createApp({
    pool,
    sessionSecret,
    ...(oidc ? { oidc } : {}),
    ...(clerk ? { clerk } : {}),
    ...(clerkWebhookSecret ? { clerkWebhookSecret } : {}),
    ...(runs ? { runs } : {}),
    // El copiloto usa el mismo proveedor que los agentes.
    copilot: ejecucion.copilot,
    sources: { assistants: ejecucion.sources },
    ...(postLoginRedirect ? { postLoginRedirect } : {}),
    publicConfig: {
      llm: { mode: ejecucion.mode },
      demoIdeas: ejecucion.demoCases.map(({ id, title, rawIdea }) => ({ id, title, rawIdea })),
      auth: {
        local: true,
        entraId: oidc !== undefined,
        // La web solo muestra Clerk si la API además lo puede validar.
        clerk: clerk && clerkPublishableKey ? { publishableKey: clerkPublishableKey } : null,
      },
    },
  });

  return { app, pool };
}
