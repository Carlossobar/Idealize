import type { IncomingMessage, ServerResponse } from 'node:http';
import { waitUntil } from '@vercel/functions';
import { withoutApiPrefix } from './api-prefix.js';
import { bootstrap } from './bootstrap.js';

/**
 * La API como función de Vercel. La web y la API comparten dominio: Vercel
 * manda acá todo lo que empieza con `/api`, como el proxy de Vite en local y
 * nginx en el contenedor.
 *
 * La composición se hace una vez por instancia, al cargar el módulo, y la
 * reusan todas las peticiones que esa instancia atiende. `waitUntil` mantiene
 * viva la función mientras una corrida trabaja después del 202, y cada paso
 * siguiente se pide al dominio de producción para que llegue a otra ejecución.
 */
const produccion = process.env['VERCEL_PROJECT_PRODUCTION_URL'];
const { app } = await bootstrap({
  keepAlive: waitUntil,
  // Cada paso de una corrida en su propia ejecución: una etapa con reintentos
  // entera no cabe en los 300 s de una función, pero cada paso sí.
  ...(produccion ? { selfUrl: `https://${produccion}` } : {}),
});

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  req.url = withoutApiPrefix(req.url ?? '/');
  app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
