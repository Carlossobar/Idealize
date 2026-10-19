import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';

/**
 * Estado del flujo OIDC entre la redirección y la vuelta.
 *
 * Va en una cookie firmada y no en memoria del servidor a propósito: con varias
 * réplicas detrás de un balanceador, la vuelta del proveedor puede caer en una
 * instancia distinta de la que inició el flujo, y un estado en memoria haría
 * fallar uno de cada N inicios de sesión sin patrón aparente.
 */
export interface FlowState {
  state: string;
  nonce: string;
  verifier: string;
  /** Expiración en segundos. Un flujo abandonado no sirve para siempre. */
  exp: number;
}

export const FLOW_COOKIE = 'idealize_oidc';

const firmar = (contenido: string, secret: string): string =>
  createHmac('sha256', secret).update(contenido).digest('base64url');

export function sealFlowState(
  estado: Omit<FlowState, 'exp'>,
  secret: string,
  ttlSeconds = 600,
): string {
  const carga: FlowState = { ...estado, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const cuerpo = Buffer.from(JSON.stringify(carga)).toString('base64url');
  return `${cuerpo}.${firmar(cuerpo, secret)}`;
}

export function openFlowState(cookie: string, secret: string): FlowState | null {
  const [cuerpo, firma] = cookie.split('.');
  if (cuerpo === undefined || firma === undefined) return null;

  const esperada = Buffer.from(firmar(cuerpo, secret));
  const recibida = Buffer.from(firma);
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null;

  try {
    const estado = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as FlowState;
    if (estado.exp <= Math.floor(Date.now() / 1000)) return null;
    return estado;
  } catch {
    return null;
  }
}

/** Lee una cookie sin depender de cookie-parser. */
export function readCookie(req: Request, nombre: string): string | null {
  const cabecera = req.headers.cookie;
  if (cabecera === undefined) return null;

  for (const parte of cabecera.split(';')) {
    const separador = parte.indexOf('=');
    if (separador === -1) continue;
    if (parte.slice(0, separador).trim() === nombre) {
      return decodeURIComponent(parte.slice(separador + 1).trim());
    }
  }
  return null;
}

/**
 * Deja la cookie del flujo.
 *
 * `httpOnly` para que ningún script de la página pueda leerla, `sameSite: lax`
 * para que sobreviva a la vuelta del proveedor sin quedar expuesta a peticiones
 * de terceros, y `secure` fuera de desarrollo.
 */
export function setFlowCookie(res: Response, valor: string, secureCookies: boolean): void {
  res.cookie(FLOW_COOKIE, valor, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies,
    path: '/auth',
    maxAge: 600_000,
  });
}

export function clearFlowCookie(res: Response, secureCookies: boolean): void {
  res.clearCookie(FLOW_COOKIE, { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/auth' });
}
