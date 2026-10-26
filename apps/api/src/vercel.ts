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
 * viva la función mientras una corrida trabaja después del 202.
 */
const { app } = await bootstrap({ keepAlive: waitUntil });

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  req.url = withoutApiPrefix(req.url ?? '/');
  app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
