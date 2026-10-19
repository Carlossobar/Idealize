import { createPool } from '@idealize/db';
import { createApp } from './app.js';
import { entraIdConfig } from './auth/oidc.js';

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
 * La ejecución de etapas necesita la cola que consume el worker. Hasta que
 * ID-155 traiga el adaptador de Azure Storage Queue, las rutas de corridas
 * responden 503 y el resto de la API funciona igual.
 */
console.warn('Ejecución de etapas deshabilitada: falta la cola de corridas (ID-155).');

const pool = createPool();
const app = createApp({ pool, sessionSecret, ...(oidc ? { oidc } : {}) });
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
