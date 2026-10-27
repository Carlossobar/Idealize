import { createHmac, timingSafeEqual } from 'node:crypto';

/** Cabecera con la firma de un `continue` que la API se manda a sí misma. */
export const CONTINUATION_HEADER = 'x-idealize-firma';

/**
 * Firma de un `continue` interno. Va atada a la corrida, así que una firma
 * filtrada no sirve para mover otra; y sale del secreto de sesión, así que no
 * hay un secreto más que configurar.
 */
export function signContinuation(secret: string, runId: string): string {
  return createHmac('sha256', secret).update(`continuar:${runId}`).digest('hex');
}

export function isValidContinuation(
  secret: string,
  runId: string,
  firma: string | undefined,
): boolean {
  if (firma === undefined) return false;
  const esperada = Buffer.from(signContinuation(secret, runId));
  const recibida = Buffer.from(firma);
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
}
