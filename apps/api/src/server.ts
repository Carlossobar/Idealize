import { createPool } from '@idealize/db';
import { createApp } from './app.js';
import { entraIdConfig } from './auth/oidc.js';
import { clerkConfig } from './auth/clerk.js';
import { stageExecutionFromEnv } from '@idealize/agents';
import { createCheckpointer, readPendingGate, readRunProgress } from '@idealize/graph';
import { InProcessRunQueue } from '@idealize/runner';
import type { RunDeps } from './runs/ports.js';

/**
 * Arranque del proceso. Todo lo que se prueba vive en `createApp`; acá solo
 * queda leer el entorno y escuchar.
 */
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
    ? clerkConfig({ frontendApiUrl: clerkFrontendApiUrl, authorizedParties: clerkAuthorizedParties })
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
          onOutcome: (command, outcome) => {
            const detalle = outcome.status === 'failed' ? `: ${outcome.error}` : '';
            console.log(`Corrida ${command.runId} (${command.type}) → ${outcome.status}${detalle}`);
          },
        }),
        readPendingGate: (runId) => readPendingGate(checkpointer, runId),
        readProgress: (runId) => readRunProgress(checkpointer, runId),
      };

if (runs === undefined) {
  console.warn('Ejecución de etapas deshabilitada: RUN_QUEUE=external y el worker todavía no existe (ID-155).');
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
  // El copiloto usa el mismo modo que los agentes: Claude, Foundry o el demo.
  copilot: ejecucion.copilot,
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
const port = Number(process.env['PORT'] ?? 3000);

const server = app.listen(port, () => {
  console.log(`API escuchando en el puerto ${port}`);
});

for (const senal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(senal, () => {
    server.close(() => {
      void pool.end().then(() => process.exit(0));
    });
  });
}
