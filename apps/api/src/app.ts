import express, { type Express } from 'express';
import type { Pool } from '@idealize/db';
import { internalRoutes } from './routes/internal.js';
import { errorHandler, notFound } from './errors.js';
import { authenticate } from './middleware/authenticate.js';
import { authRoutes, type AuthDeps } from './routes/auth.js';
import { clerkWebhookRoutes } from './routes/clerk-webhooks.js';
import { projectRoutes } from './routes/projects.js';
import { documentRoutes } from './routes/documents.js';
import { runRoutes } from './routes/runs.js';
import { copilotRoutes } from './routes/copilot.js';
import { sourceRoutes, type SourceDeps } from './routes/sources.js';
import type { Copilot } from '@idealize/agents';
import type { RunDeps } from './runs/ports.js';

/**
 * Configuración pública para la app web: qué formas de entrar hay y de dónde
 * salen las respuestas de los agentes. No lleva nada secreto: la clave
 * publicable de Clerk es pública por diseño.
 */
export interface PublicConfig {
  llm: { mode: 'vertex' | 'foundry' | 'anthropic' | 'demo' };
  /** Ideas del golden set, para probar el modo demo con contenido coherente. */
  demoIdeas: { id: string; title: string; rawIdea: string }[];
  auth: {
    local: true;
    entraId: boolean;
    clerk: { publishableKey: string } | null;
  };
}

export interface AppDeps {
  pool: Pool;
  /** Secreto con el que se firman las sesiones. */
  sessionSecret: string;
  /** Configuración del SSO. Sin ella, las rutas del proveedor responden 503. */
  oidc?: AuthDeps['oidc'];
  /** Inyectables para probar el SSO sin salir a la red. */
  fetchImpl?: AuthDeps['fetchImpl'];
  keyStore?: AuthDeps['keyStore'];
  secureCookies?: boolean;
  /** Instancia de Clerk (ID-195). Sin ella, `POST /auth/clerk` responde 503. */
  clerk?: AuthDeps['clerk'];
  clerkKeyStore?: AuthDeps['clerkKeyStore'];
  /** Secreto de firma de los webhooks de Clerk. Sin él, el webhook responde 503. */
  clerkWebhookSecret?: string;
  /** Lo que la web necesita saber antes de iniciar sesión. Se sirve en `GET /config`. */
  publicConfig?: PublicConfig;
  /** Ver `AuthDeps.postLoginRedirect`. */
  postLoginRedirect?: string;
  /** Reloj inyectable para probar la ventana de antigüedad de los webhooks. */
  now?: () => number;
  /**
   * Cola y lector del checkpointer para ejecutar etapas. Sin ellos, las rutas
   * de corridas responden 503 pero la autorización se sigue verificando.
   */
  runs?: RunDeps;
  /**
   * Copiloto del proyecto (C1). Sin él, el historial se puede leer pero
   * preguntar responde 503.
   */
  copilot?: Copilot;
  /**
   * Título con IA (C2), brief de fuentes (S1) y lector de enlaces. Sin los
   * asistentes, el título sale de la primera frase y el brief responde 503.
   */
  sources?: SourceDeps;
}

/**
 * Construye la aplicación sin escucharla.
 *
 * Separar `createApp` de `listen` es lo que permite que la matriz de
 * autorización (ID-24) corra la API entera en proceso, sin puertos ni esperas.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();

  // Los avisos de Clerk van antes del parser de JSON: su firma es sobre el
  // cuerpo crudo, y una vez parseado ya no se pueden reconstruir esos bytes.
  // No llevan sesión porque los manda Clerk, no una persona; los autentica la
  // firma.
  app.use(
    '/webhooks/clerk',
    clerkWebhookRoutes({
      pool: deps.pool,
      ...(deps.clerkWebhookSecret ? { secret: deps.clerkWebhookSecret } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );

  app.use(express.json({ limit: '1mb' }));

  // Lo único que no exige identidad: sirve para el smoke test del despliegue.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // También público: la web lo pide antes de que haya sesión para saber qué
  // botones de inicio de sesión mostrar.
  app.get('/config', (_req, res) => {
    res.json(
      deps.publicConfig ?? {
        llm: { mode: 'demo' },
        demoIdeas: [],
        auth: { local: true, entraId: deps.oidc !== undefined, clerk: null },
      },
    );
  });

  // Autenticación: registro, login local y el ida y vuelta con el proveedor.
  // Es lo único, además de /health, que se puede tocar sin sesión.
  app.use(
    '/auth',
    authRoutes({
      pool: deps.pool,
      sessionSecret: deps.sessionSecret,
      ...(deps.oidc ? { oidc: deps.oidc } : {}),
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.keyStore ? { keyStore: deps.keyStore } : {}),
      ...(deps.secureCookies !== undefined ? { secureCookies: deps.secureCookies } : {}),
      ...(deps.clerk ? { clerk: deps.clerk } : {}),
      ...(deps.postLoginRedirect ? { postLoginRedirect: deps.postLoginRedirect } : {}),
      ...(deps.clerkKeyStore ? { clerkKeyStore: deps.clerkKeyStore } : {}),
    }),
  );

  // Lo que la API se manda a sí misma: sin sesión, autenticado con una firma.
  app.use('/internos', internalRoutes(deps.sessionSecret, deps.runs));

  // De acá para abajo, todo pide sesión. Es una decisión de orden: una ruta
  // nueva queda protegida por omisión, y abrirla requiere un acto deliberado.
  app.use(
    '/proyectos',
    authenticate(deps.sessionSecret),
    projectRoutes(deps.pool, deps.sources?.assistants),
    documentRoutes(deps.pool),
    sourceRoutes(deps.pool, deps.sources),
    runRoutes(deps.pool, deps.runs),
    copilotRoutes(
      deps.pool,
      deps.copilot
        ? {
            copilot: deps.copilot,
            ...(deps.runs ? { readPendingGate: deps.runs.readPendingGate } : {}),
          }
        : undefined,
    ),
  );

  app.use((_req, _res, next) => {
    next(notFound('Esa ruta no existe.'));
  });
  app.use(errorHandler);

  return app;
}
