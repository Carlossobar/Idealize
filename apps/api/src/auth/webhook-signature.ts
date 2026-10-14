import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verificación de los webhooks de Clerk, que los firma y entrega con Svix.
 *
 * Se implementa a mano y no con la librería `svix` por la misma razón que la
 * sesión propia: es un HMAC-SHA256 contra un secreto que controlamos, y el
 * algoritmo es corto y está fijado por el emisor. Lo delicado —comparar en
 * tiempo constante y acotar la antigüedad— está acá y tiene su test, incluido
 * el vector de prueba publicado por Svix.
 */
export interface WebhookHeaders {
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
}

export interface VerifyWebhookOptions {
  /** Secreto de firma del endpoint, con o sin el prefijo `whsec_`. */
  secret: string;
  headers: WebhookHeaders;
  /** El cuerpo tal como llegó. Reserializar el JSON cambia los bytes firmados. */
  rawBody: Buffer | string;
  /**
   * Antigüedad máxima aceptada, en segundos. Acotarla es lo que impide
   * reenviar más tarde un mensaje legítimo capturado.
   */
  toleranceSeconds?: number;
  now?: () => number;
}

export function verifyWebhookSignature(options: VerifyWebhookOptions): boolean {
  const { id, timestamp, signature } = options.headers;
  if (!id || !timestamp || !signature) return false;

  const segundos = Number(timestamp);
  if (!Number.isInteger(segundos)) return false;

  const ahora = Math.floor((options.now?.() ?? Date.now()) / 1000);
  if (Math.abs(ahora - segundos) > (options.toleranceSeconds ?? 300)) return false;

  const clave = Buffer.from(options.secret.replace(/^whsec_/, ''), 'base64');
  const esperada = Buffer.from(
    createHmac('sha256', clave)
      .update(`${id}.${timestamp}.`)
      .update(options.rawBody)
      .digest('base64'),
  );

  // La cabecera puede traer varias firmas (`v1,<firma> v1,<otra>`) mientras se
  // rota el secreto: basta con que una coincida.
  return signature.split(' ').some((entrada) => {
    const [version, firma] = entrada.split(',');
    if (version !== 'v1' || firma === undefined) return false;
    const recibida = Buffer.from(firma);
    return recibida.length === esperada.length && timingSafeEqual(recibida, esperada);
  });
}
