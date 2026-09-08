import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

/**
 * Cliente OIDC con PKCE para el proveedor de identidad externo.
 *
 * La validación del `id_token` se delega en `jose` a propósito, y es la única
 * dependencia de terceros del módulo de autenticación. La sesión propia sí se
 * firma a mano —es HMAC contra un secreto que controlamos—, pero verificar un
 * token ajeno implica descubrir claves, rotarlas y rechazar una decena de
 * variantes malformadas: es donde una implementación casera deja agujeros que
 * no se notan hasta que alguien los usa.
 */
export interface OidcConfig {
  /** Emisor esperado en el `iss` del token. */
  issuer: string;
  /** Endpoint de autorización del proveedor. */
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** URL del juego de claves públicas del proveedor. */
  jwksUri: string;
  clientId: string;
  clientSecret: string;
  /** A dónde vuelve el proveedor tras autenticar. Debe coincidir con el registro. */
  redirectUri: string;
  scopes?: string[];
}

/** Configuración de Entra ID a partir del identificador del tenant. */
export function entraIdConfig(input: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): OidcConfig {
  const base = `https://login.microsoftonline.com/${input.tenantId}/v2.0`;
  return {
    issuer: base,
    authorizationEndpoint: `${base}/authorize`,
    tokenEndpoint: `${base}/token`,
    jwksUri: `${base}/keys`,
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    redirectUri: input.redirectUri,
    scopes: ['openid', 'profile', 'email'],
  };
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

/**
 * Par PKCE.
 *
 * El verificador se queda del lado del servidor y solo viaja en el intercambio
 * final; lo que se manda en la redirección es su hash. Sin esto, alguien que
 * intercepte el `code` en la vuelta puede canjearlo, porque el `code` solo no
 * demuestra que quien lo canjea sea quien lo pidió.
 */
export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export interface AuthorizationRequest {
  url: string;
  state: string;
  nonce: string;
  verifier: string;
}

/** Arma la URL a la que se redirige al usuario para que se autentique. */
export function buildAuthorizationRequest(config: OidcConfig): AuthorizationRequest {
  const { verifier, challenge } = createPkcePair();
  const state = randomBytes(16).toString('base64url');
  const nonce = randomBytes(16).toString('base64url');

  const url = new URL(config.authorizationEndpoint);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('scope', (config.scopes ?? ['openid', 'profile', 'email']).join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');

  return { url: url.toString(), state, nonce, verifier };
}

export class OidcError extends Error {
  constructor(readonly reason: string) {
    super(`El inicio de sesión con el proveedor falló: ${reason}`);
    this.name = 'OidcError';
  }
}

/** Identidad que el proveedor afirma, ya verificada. */
export interface ExternalIdentity {
  /** Identificador estable de la cuenta en el proveedor. */
  subject: string;
  email: string;
  displayName: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ExchangeOptions {
  config: OidcConfig;
  code: string;
  verifier: string;
  /** Nonce que se mandó en la autorización: debe volver dentro del token. */
  nonce: string;
  fetchImpl?: FetchLike;
  /**
   * Resolutor de claves de firma. Inyectable para probar contra un proveedor de
   * mentira sin salir a la red: local y remoto cumplen el mismo contrato.
   */
  keyStore?: JWTVerifyGetKey;
}

/**
 * Canjea el código por el `id_token` y devuelve la identidad ya verificada.
 *
 * Se comprueban firma, emisor, audiencia, expiración y `nonce`. El `nonce` es
 * lo que impide reinyectar un token legítimo obtenido en otra sesión: sin él,
 * un token válido de otro inicio de sesión sirve igual.
 */
export async function exchangeCodeForIdentity(
  options: ExchangeOptions,
): Promise<ExternalIdentity> {
  const { config, code, verifier, nonce } = options;
  const fetchImpl = options.fetchImpl ?? fetch;

  const respuesta = await fetchImpl(config.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code_verifier: verifier,
    }).toString(),
  });

  if (!respuesta.ok) {
    throw new OidcError(`el proveedor rechazó el código (HTTP ${respuesta.status})`);
  }

  const cuerpo = (await respuesta.json()) as { id_token?: string };
  if (typeof cuerpo.id_token !== 'string') {
    throw new OidcError('la respuesta no trae id_token');
  }

  const keyStore = options.keyStore ?? createRemoteJWKSet(new URL(config.jwksUri));

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(cuerpo.id_token, keyStore, {
      issuer: config.issuer,
      audience: config.clientId,
      // Sin esto, un token firmado con `alg: none` o con un algoritmo simétrico
      // y la clave pública como secreto pasaría la verificación.
      algorithms: ['RS256'],
    }));
  } catch (error) {
    throw new OidcError(`el id_token no valida (${(error as Error).message})`);
  }

  if (payload['nonce'] !== nonce) {
    throw new OidcError('el nonce no corresponde a esta sesión');
  }

  const subject = payload.sub;
  if (typeof subject !== 'string' || subject === '') {
    throw new OidcError('el id_token no identifica a nadie');
  }

  const email = (payload['email'] ?? payload['preferred_username']) as string | undefined;
  if (typeof email !== 'string' || !email.includes('@')) {
    throw new OidcError('el proveedor no entregó un correo utilizable');
  }

  return {
    subject,
    email,
    displayName: (payload['name'] as string | undefined) ?? email,
  };
}
