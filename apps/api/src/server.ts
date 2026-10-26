import { bootstrap } from './bootstrap.js';

/** Arranque del proceso: arma la API desde el entorno y escucha. */
const { app, pool } = await bootstrap();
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
