import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Token de sesión propio, firmado con HMAC-SHA256.
 *
 * Es deliberadamente pequeño y sin dependencias: lo único que necesita la
 * plataforma es transportar de forma verificable quién es el usuario entre una
 * petición y la siguiente. El token del proveedor externo (ID-25) se valida
 * aparte y contra sus claves públicas; lo que se emite después de ese
 * intercambio es esto.
 */
/** Cómo se autenticó la persona antes de recibir la sesión. */
export type SessionVia = 'local' | 'entra-id' | 'clerk';

export interface SessionClaims {
  /** Id del usuario en `users`. */
  sub: string;
  email: string;
  /** Expiración en segundos desde la época. */
  exp: number;
  /** Cómo entró: sirve para auditar y para forzar re-login por proveedor. */
  via: SessionVia;
}

export class InvalidSessionError extends Error {
  constructor(readonly reason: string) {
    super(`Sesión inválida: ${reason}`);
    this.name = 'InvalidSessionError';
  }
}

const b64url = (dato: Buffer | string): string =>
  Buffer.from(dato).toString('base64url');

const firmar = (contenido: string, secret: string): string =>
  createHmac('sha256', secret).update(contenido).digest('base64url');

export interface SignOptions {
  /** Vida del token en segundos. Por defecto, ocho horas. */
  ttlSeconds?: number;
  now?: () => number;
}

export function signSession(
  claims: Omit<SessionClaims, 'exp'>,
  secret: string,
  options: SignOptions = {},
): string {
  const ahora = options.now?.() ?? Date.now();
  const payload: SessionClaims = {
    ...claims,
    exp: Math.floor(ahora / 1000) + (options.ttlSeconds ?? 8 * 60 * 60),
  };

  const cabecera = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const cuerpo = b64url(JSON.stringify(payload));
  const contenido = `${cabecera}.${cuerpo}`;

  return `${contenido}.${firmar(contenido, secret)}`;
}

/**
 * Verifica la firma y la expiración.
 *
 * La comparación de firmas es en tiempo constante: comparar con `===` filtra,
 * por el tiempo que tarda, cuántos caracteres del principio acertó quien lo
 * intenta.
 */
export function verifySession(
  token: string,
  secret: string,
  options: { now?: () => number } = {},
): SessionClaims {
  const partes = token.split('.');
  if (partes.length !== 3) throw new InvalidSessionError('el formato no es de tres partes');

  const [cabecera, cuerpo, firma] = partes as [string, string, string];
  const esperada = firmar(`${cabecera}.${cuerpo}`, secret);

  const recibidaBuf = Buffer.from(firma);
  const esperadaBuf = Buffer.from(esperada);
  if (
    recibidaBuf.length !== esperadaBuf.length ||
    !timingSafeEqual(recibidaBuf, esperadaBuf)
  ) {
    throw new InvalidSessionError('la firma no corresponde');
  }

  let claims: SessionClaims;
  try {
    claims = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as SessionClaims;
  } catch {
    throw new InvalidSessionError('el contenido no es JSON');
  }

  if (typeof claims.sub !== 'string' || claims.sub === '') {
    throw new InvalidSessionError('no dice de quién es');
  }

  const ahora = Math.floor((options.now?.() ?? Date.now()) / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= ahora) {
    throw new InvalidSessionError('expiró');
  }

  return claims;
}

/** Extrae el token de una cabecera `Authorization: Bearer <token>`. */
export function bearerToken(header: string | undefined): string | null {
  if (header === undefined) return null;
  const [esquema, token] = header.split(' ');
  if (esquema?.toLowerCase() !== 'bearer' || token === undefined || token === '') return null;
  return token;
}
