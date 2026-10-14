import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { OidcError, type ExternalIdentity } from './oidc.js';

/**
 * Validación del token de sesión de Clerk (ID-195).
 *
 * Clerk es quien autentica —passkey, SSO o lo que se habilite en su panel— y
 * el navegador recibe de él un token de sesión de vida corta. Ese token no es
 * la sesión de Idealize: se canjea una sola vez en `POST /auth/clerk` por la
 * sesión propia, igual que el `id_token` de Entra ID. Así el resto de la API,
 * y la matriz de autorización, no saben ni les importa cómo entró nadie.
 */
export interface ClerkConfig {
  /** URL del Frontend API de la instancia. Es el `iss` de sus tokens. */
  issuer: string;
  /** Juego de claves públicas de la instancia. */
  jwksUri: string;
  /**
   * Orígenes desde los que se acepta un token (`azp`). Sin esta comprobación,
   * un token emitido para otro sitio que use la misma instancia serviría acá.
   */
  authorizedParties: string[];
}

/** Configuración a partir del Frontend API, que es lo que muestra el panel de Clerk. */
export function clerkConfig(input: {
  frontendApiUrl: string;
  authorizedParties: string[];
}): ClerkConfig {
  const issuer = input.frontendApiUrl.replace(/\/+$/, '');
  return {
    issuer,
    jwksUri: `${issuer}/.well-known/jwks.json`,
    authorizedParties: input.authorizedParties.map((origen) => origen.replace(/\/+$/, '')),
  };
}

export interface ClerkVerifyOptions {
  config: ClerkConfig;
  token: string;
  /** Resolutor de claves. Inyectable para probar sin salir a la red. */
  keyStore?: JWTVerifyGetKey;
}

/** Resolutores remotos por URL: cada uno guarda en caché las claves que descarga. */
const remotos = new Map<string, JWTVerifyGetKey>();

const resolutorRemoto = (jwksUri: string): JWTVerifyGetKey => {
  let resolutor = remotos.get(jwksUri);
  if (resolutor === undefined) {
    resolutor = createRemoteJWKSet(new URL(jwksUri));
    remotos.set(jwksUri, resolutor);
  }
  return resolutor;
};

/**
 * Verifica el token de sesión y devuelve la identidad que afirma.
 *
 * Se comprueban firma, emisor, expiración, `nbf`, `azp` y el estado de la
 * sesión. El correo no viene en el token por defecto: hay que agregarlo como
 * claim en el panel de Clerk (ver `docs/sso-clerk-passkeys.md`). Si falta, se
 * rechaza en vez de inventar uno, porque la cuenta se crea con ese correo.
 */
export async function verifyClerkSessionToken(
  options: ClerkVerifyOptions,
): Promise<ExternalIdentity> {
  const { config, token } = options;
  const keyStore = options.keyStore ?? resolutorRemoto(config.jwksUri);

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, keyStore, {
      issuer: config.issuer,
      // Igual que con Entra ID: fijar el algoritmo es lo que impide colar un
      // token con `alg: none` o firmado con la clave pública como secreto.
      algorithms: ['RS256'],
      // El token de Clerk vive alrededor de un minuto, así que unos segundos de
      // desfase entre relojes bastan para rechazar canjes legítimos.
      clockTolerance: 5,
    }));
  } catch (error) {
    throw new OidcError(`el token de Clerk no valida (${(error as Error).message})`);
  }

  // `azp` es el origen de la página que pidió el token. Se exige presente: el
  // único cliente de Idealize es el navegador, y Clerk siempre lo incluye ahí.
  const azp = payload['azp'];
  if (typeof azp !== 'string' || !config.authorizedParties.includes(azp)) {
    throw new OidcError('el token se emitió para un origen no autorizado');
  }

  // Una sesión `pending` todavía tiene tareas obligatorias por cumplir en Clerk.
  const estado = payload['sts'];
  if (estado !== undefined && estado !== 'active') {
    throw new OidcError(`la sesión de Clerk no está activa (${String(estado)})`);
  }

  const subject = payload.sub;
  if (typeof subject !== 'string' || subject === '') {
    throw new OidcError('el token de Clerk no identifica a nadie');
  }

  const email = payload['email'];
  if (typeof email !== 'string' || !email.includes('@')) {
    throw new OidcError('el token de Clerk no trae un correo utilizable');
  }

  const nombre = payload['name'];
  return {
    subject,
    email,
    displayName: typeof nombre === 'string' && nombre.trim() !== '' ? nombre.trim() : email,
  };
}
