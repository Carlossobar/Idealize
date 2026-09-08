import { createPool } from '@idealize/db';
import { createApp } from './app.js';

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

const pool = createPool();
const app = createApp({ pool, sessionSecret });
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
