import type { NextFunction, Request, Response } from 'express';
import type { Pool } from '@idealize/db';
import { findRole } from '@idealize/db';
import { roleSatisfies, type ProjectRole } from '@idealize/schemas';
import { forbidden, notFound } from '../errors.js';
import { pathParam } from '../params.js';
import { currentUser } from './authenticate.js';

/**
 * Resuelve la membresía sobre el proyecto de la ruta y exige un rol mínimo.
 *
 * Las tres respuestas posibles no son intercambiables:
 *
 * - **401** ya lo resolvió `authenticate`: sin identidad no se llega hasta acá.
 * - **404** cuando el usuario no participa en el proyecto. No se comprueba
 *   siquiera si el proyecto existe, porque la respuesta debe ser idéntica en
 *   los dos casos: si un id ajeno diera 403 y uno inventado 404, probar ids
 *   revelaría qué proyectos hay.
 * - **403** cuando participa pero su rol no alcanza. Ahí sí conoce el recurso,
 *   así que decirle que le falta permiso no filtra nada y es la información
 *   que necesita para pedir acceso.
 *
 * La comprobación es siempre contra la base, con el id de la sesión. Nunca
 * contra un rol que venga en el cuerpo, en la query o en una cabecera: eso
 * volvería la autorización un parámetro que el cliente elige.
 */
export function requireRole(pool: Pool, required: ProjectRole, param = 'proyectoId') {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const usuario = currentUser(req);
      const projectId = pathParam(req, param);

      const role = await findRole(pool, projectId, usuario.sub);
      if (role === null) {
        next(notFound());
        return;
      }

      if (!roleSatisfies(role, required)) {
        next(
          forbidden(
            `Tu rol en este proyecto es "${role}" y esta acción necesita "${required}" o más.`,
          ),
        );
        return;
      }

      req.membership = { projectId, role };
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Membresía ya resuelta, o error de programación si el middleware no corrió. */
export function currentMembership(req: Request): { projectId: string; role: ProjectRole } {
  if (req.membership === undefined) {
    throw new Error('Ruta sin `requireRole`: no hay membresía resuelta.');
  }
  return req.membership;
}
