import type { NextFunction, Request, Response } from 'express';
import type { ProjectRole } from '@idealize/schemas';
import { bearerToken, verifySession, type SessionClaims } from '../auth/session.js';
import { unauthorized } from '../errors.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Identidad ya verificada. Solo existe después de `authenticate`. */
      user?: SessionClaims;
      /** Rol en el proyecto de la ruta. Solo existe después de `requireRole`. */
      membership?: { projectId: string; role: ProjectRole };
    }
  }
}

/**
 * Verifica la sesión y deja la identidad en `req.user`.
 *
 * Solo responde 401: distinguir "no sé quién eres" de "sé quién eres pero no
 * puedes" es lo que permite a un cliente saber si le sirve reintentar con
 * credenciales. Lo segundo es trabajo de `requireRole`.
 */
export function authenticate(secret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = bearerToken(req.headers.authorization);
    if (token === null) {
      next(unauthorized());
      return;
    }

    try {
      req.user = verifySession(token, secret);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Identidad ya verificada, o error de programación si el middleware no corrió. */
export function currentUser(req: Request): SessionClaims {
  if (req.user === undefined) {
    throw new Error('Ruta sin `authenticate`: no hay identidad que usar.');
  }
  return req.user;
}
