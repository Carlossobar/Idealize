import express, { type Express } from 'express';
import type { Pool } from '@idealize/db';
import { errorHandler, notFound } from './errors.js';
import { authenticate } from './middleware/authenticate.js';
import { projectRoutes } from './routes/projects.js';

export interface AppDeps {
  pool: Pool;
  /** Secreto con el que se firman las sesiones. */
  sessionSecret: string;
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

  // De acá para abajo, todo pide sesión. Es una decisión de orden: una ruta
  // nueva queda protegida por omisión, y abrirla requiere un acto deliberado.
  app.use('/proyectos', authenticate(deps.sessionSecret), projectRoutes(deps.pool));

  app.use((_req, _res, next) => {
    next(notFound('Esa ruta no existe.'));
  });
  app.use(errorHandler);

  return app;
}
