import express, { type Express } from 'express';
import type { Pool } from '@idealize/db';
import { errorHandler, notFound } from './errors.js';
import { authenticate } from './middleware/authenticate.js';
import { authRoutes, type AuthDeps } from './routes/auth.js';
import { projectRoutes } from './routes/projects.js';
import { runRoutes } from './routes/runs.js';
import type { RunDeps } from './runs/ports.js';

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
  /**
   * Cola y lector del checkpointer para ejecutar etapas. Sin ellos, las rutas
   * de corridas responden 503 pero la autorización se sigue verificando.
   */
  runs?: RunDeps;
}

/**
 * Construye la aplicación sin escucharla.
 *
 * Separar `createApp` de `listen` es lo que permite que la matriz de
 * autorización (ID-24) corra la API entera en proceso, sin puertos ni esperas.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Lo único que no exige identidad: sirve para el smoke test del despliegue.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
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
    }),
  );

  // De acá para abajo, todo pide sesión. Es una decisión de orden: una ruta
  // nueva queda protegida por omisión, y abrirla requiere un acto deliberado.
  app.use(
    '/proyectos',
    authenticate(deps.sessionSecret),
    projectRoutes(deps.pool),
    runRoutes(deps.pool, deps.runs),
  );

  app.use((_req, _res, next) => {
    next(notFound('Esa ruta no existe.'));
  });
  app.use(errorHandler);

  return app;
}
