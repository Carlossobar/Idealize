import { Router } from 'express';
import { z } from 'zod';
import type { Pool } from '@idealize/db';
import {
  DuplicateError,
  createUser,
  findUserByExternalIdentity,
  findUserById,
  findUserForLogin,
  recordAudit,
} from '@idealize/db';
import type { PlatformUser } from '@idealize/schemas';
import { badRequest, conflict, unauthorized } from '../errors.js';
import { authenticate, currentUser } from '../middleware/authenticate.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { bearerToken, signSession, type SessionVia } from '../auth/session.js';
import {
  buildAuthorizationRequest,
  exchangeCodeForIdentity,
  type FetchLike,
  type OidcConfig,
} from '../auth/oidc.js';
import { verifyClerkSessionToken, type ClerkConfig } from '../auth/clerk.js';
import {
  FLOW_COOKIE,
  clearFlowCookie,
  openFlowState,
  readCookie,
  sealFlowState,
  setFlowCookie,
} from '../auth/flow-state.js';

const Registro = z.object({
  email: z.email(),
  displayName: z.string().trim().min(1).max(120),
  password: z.string().min(12, 'La contraseña debe tener al menos 12 caracteres.'),
});

const Credenciales = z.object({ email: z.email(), password: z.string().min(1) });

export interface AuthDeps {
  pool: Pool;
  sessionSecret: string;
  /** Configuración del proveedor externo. Sin ella, el SSO responde 503. */
  oidc?: OidcConfig;
  /** Inyectables para probar el flujo sin salir a la red. */
  fetchImpl?: FetchLike;
  keyStore?: Parameters<typeof exchangeCodeForIdentity>[0]['keyStore'];
  /** `false` solo en desarrollo local sin HTTPS. */
  secureCookies?: boolean;
  /**
   * A dónde vuelve el navegador tras el SSO de Entra ID, con el token en el
   * fragmento. Sin ella, la vuelta responde la sesión en JSON.
   */
  postLoginRedirect?: string;
  /** Instancia de Clerk. Sin ella, `POST /auth/clerk` responde 503. */
  clerk?: ClerkConfig;
  /** Resolutor de claves de Clerk, para probar sin salir a la red. */
  clerkKeyStore?: Parameters<typeof verifyClerkSessionToken>[0]['keyStore'];
}

function parse<T extends z.ZodType>(schema: T, cuerpo: unknown): z.infer<T> {
  const resultado = schema.safeParse(cuerpo);
  if (!resultado.success) {
    throw badRequest(resultado.error.issues.map((issue) => issue.message).join('; '));
  }
  return resultado.data;
}

export function authRoutes(deps: AuthDeps): Router {
  const router = Router();
  const secureCookies = deps.secureCookies ?? process.env['NODE_ENV'] === 'production';

  const emitirSesion = (usuario: PlatformUser, via: SessionVia) => ({
    token: signSession({ sub: usuario.id, email: usuario.email, via }, deps.sessionSecret),
    user: usuario,
  });

  router.post('/registro', async (req, res) => {
    const datos = parse(Registro, req.body);

    try {
      const usuario = await createUser(deps.pool, {
        email: datos.email,
        displayName: datos.displayName,
        passwordHash: await hashPassword(datos.password),
      });
      res.status(201).json(emitirSesion(usuario, 'local'));
    } catch (error) {
      // No se distingue "ya existe" de otro fallo hacia afuera: decir que un
      // correo está registrado convierte el registro en un detector de cuentas.
      if (error instanceof DuplicateError) {
        throw badRequest('No se pudo crear la cuenta con esos datos.');
      }
      throw error;
    }
  });

  router.post('/sesion', async (req, res) => {
    const datos = parse(Credenciales, req.body);
    const encontrado = await findUserForLogin(deps.pool, datos.email);

    /*
     * La misma respuesta para un correo inexistente y una contraseña mala. Y se
     * verifica igual aunque el usuario no exista —contra un hash de descarte—
     * para que el tiempo de respuesta no revele cuáles cuentas existen.
     */
    const hash = encontrado?.passwordHash ?? 'scrypt$c2FsZGVkZXNjYXJ0ZQ$aGFzaGRlZGVzY2FydGU';
    const coincide = await verifyPassword(datos.password, hash);

    if (encontrado === null || encontrado.passwordHash === null || !coincide) {
      throw unauthorized('Correo o contraseña incorrectos.');
    }

    await recordAudit(deps.pool, {
      actorId: encontrado.user.id,
      action: 'session.started',
      entityType: 'user',
      entityId: encontrado.user.id,
      detail: { via: 'local' },
    });

    res.json(emitirSesion(encontrado.user, 'local'));
  });

  // La única ruta de este router que exige sesión: las demás existen justamente
  // para conseguir una.
  router.get('/yo', authenticate(deps.sessionSecret), async (req, res) => {
    const usuario = await findUserById(deps.pool, currentUser(req).sub);
    if (usuario === null) throw unauthorized('Tu cuenta ya no existe.');
    res.json(usuario);
  });

  /** Comienzo del SSO: redirige al proveedor con PKCE. */
  router.get('/entra-id', (_req, res) => {
    if (deps.oidc === undefined) {
      res.status(503).json({
        error: 'SSO_NO_CONFIGURADO',
        message: 'El inicio de sesión con Entra ID no está configurado en este entorno.',
      });
      return;
    }

    const peticion = buildAuthorizationRequest(deps.oidc);
    setFlowCookie(
      res,
      sealFlowState(
        { state: peticion.state, nonce: peticion.nonce, verifier: peticion.verifier },
        deps.sessionSecret,
      ),
      secureCookies,
    );
    res.redirect(302, peticion.url);
  });

  /** Vuelta del proveedor: valida, casa la identidad y emite sesión propia. */
  router.get('/entra-id/callback', async (req, res) => {
    if (deps.oidc === undefined) {
      res.status(503).json({ error: 'SSO_NO_CONFIGURADO', message: 'SSO no configurado.' });
      return;
    }

    const cookie = readCookie(req, FLOW_COOKIE);
    const flujo = cookie === null ? null : openFlowState(cookie, deps.sessionSecret);
    clearFlowCookie(res, secureCookies);

    if (flujo === null) {
      throw badRequest('El inicio de sesión expiró o se abrió en otra ventana. Vuelve a empezar.');
    }

    const code = req.query['code'];
    const state = req.query['state'];
    if (typeof code !== 'string' || typeof state !== 'string') {
      throw badRequest('El proveedor no devolvió código y estado.');
    }

    // El `state` es lo que ata esta vuelta al inicio que salió de este navegador:
    // sin compararlo, cualquiera puede provocar un inicio de sesión ajeno.
    if (state !== flujo.state) throw badRequest('El estado no corresponde a este inicio de sesión.');

    const identidad = await exchangeCodeForIdentity({
      config: deps.oidc,
      code,
      verifier: flujo.verifier,
      nonce: flujo.nonce,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.keyStore ? { keyStore: deps.keyStore } : {}),
    });

    const existente = await findUserByExternalIdentity(deps.pool, 'entra-id', identidad.subject);
    const usuario =
      existente ??
      (await createUser(deps.pool, {
        email: identidad.email,
        displayName: identidad.displayName,
        externalProvider: 'entra-id',
        externalSubject: identidad.subject,
      }));

    await recordAudit(deps.pool, {
      actorId: usuario.id,
      action: 'session.started',
      entityType: 'user',
      entityId: usuario.id,
      detail: { via: 'entra-id', nuevo: existente === null },
    });

    const sesion = emitirSesion(usuario, 'entra-id');
    // Con la app web, la vuelta del proveedor tiene que terminar en la web y no
    // en un JSON. El token va en el fragmento: el navegador no lo manda al
    // servidor, así que no queda en ningún log de acceso.
    if (deps.postLoginRedirect) {
      res.redirect(302, `${deps.postLoginRedirect}#token=${encodeURIComponent(sesion.token)}`);
      return;
    }
    res.json(sesion);
  });

  /**
   * Canje del token de sesión de Clerk por la sesión de Idealize (ID-195).
   *
   * El navegador ya se autenticó en Clerk —con passkey o por SSO— y manda acá
   * el token que le dio `getToken()`. Viaja en la cabecera `Authorization` y no
   * en una cookie, así que otra página no puede provocar el canje por su cuenta.
   */
  router.post('/clerk', async (req, res) => {
    if (deps.clerk === undefined) {
      res.status(503).json({
        error: 'SSO_NO_CONFIGURADO',
        message: 'El inicio de sesión con Clerk no está configurado en este entorno.',
      });
      return;
    }

    const token = bearerToken(req.headers.authorization);
    if (token === null) throw unauthorized('Falta el token de sesión de Clerk.');

    const identidad = await verifyClerkSessionToken({
      config: deps.clerk,
      token,
      ...(deps.clerkKeyStore ? { keyStore: deps.clerkKeyStore } : {}),
    });

    const existente = await findUserByExternalIdentity(deps.pool, 'clerk', identidad.subject);
    let usuario = existente;
    if (usuario === null) {
      try {
        usuario = await createUser(deps.pool, {
          email: identidad.email,
          displayName: identidad.displayName,
          externalProvider: 'clerk',
          externalSubject: identidad.subject,
        });
      } catch (error) {
        if (!(error instanceof DuplicateError)) throw error;

        // Dos canjes simultáneos de la misma persona nueva: el otro ganó la
        // carrera y la cuenta ya existe. Se usa esa.
        usuario = await findUserByExternalIdentity(deps.pool, 'clerk', identidad.subject);
        if (usuario === null) {
          // El correo es de una cuenta que entra por otro camino. No se fusionan
          // solas: casar por correo es justo lo que `findUserByExternalIdentity`
          // evita. Decirlo no filtra nada, porque Clerk ya verificó que quien
          // pregunta es dueño de ese buzón.
          throw conflict(
            'Ya hay una cuenta con ese correo que entra de otra forma. Inicia sesión como lo haces habitualmente.',
            'CUENTA_EXISTENTE',
          );
        }
      }
    }

    await recordAudit(deps.pool, {
      actorId: usuario.id,
      action: 'session.started',
      entityType: 'user',
      entityId: usuario.id,
      detail: { via: 'clerk', nuevo: existente === null },
    });

    res.json(emitirSesion(usuario, 'clerk'));
  });

  return router;
}
