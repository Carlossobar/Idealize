import express, { Router } from 'express';
import { z } from 'zod';
import type { Pool } from '@idealize/db';
import {
  DuplicateError,
  findUserByExternalIdentity,
  recordAudit,
  updateExternalUserProfile,
} from '@idealize/db';
import { HttpError, badRequest } from '../errors.js';
import { verifyWebhookSignature } from '../auth/webhook-signature.js';

export interface ClerkWebhookDeps {
  pool: Pool;
  /** Secreto de firma del endpoint (`whsec_…`). Sin él, el webhook responde 503. */
  secret?: string;
  now?: () => number;
}

const Evento = z.object({ type: z.string(), data: z.record(z.string(), z.unknown()) });

const UsuarioClerk = z.object({
  id: z.string().min(1),
  first_name: z.string().nullish(),
  last_name: z.string().nullish(),
  username: z.string().nullish(),
  primary_email_address_id: z.string().nullish(),
  email_addresses: z.array(z.object({ id: z.string(), email_address: z.string() })).default([]),
});

const UsuarioBorrado = z.object({ id: z.string().min(1) });

/**
 * Avisos de Clerk sobre cambios en las cuentas (ID-195).
 *
 * - `user.updated` sincroniza correo y nombre de quien ya entró a Idealize.
 * - `user.deleted` deja constancia en la bitácora. La fila no se borra: un
 *   usuario con historial no se elimina (regla 3 del modelo de datos), y sin
 *   cuenta en Clerk no puede conseguir sesiones nuevas.
 * - `user.created` y el resto se aceptan y se ignoran: la cuenta de Idealize
 *   nace en el primer inicio de sesión, no cuando alguien se registra en Clerk.
 *
 * Responder 2xx a lo que se ignora es deliberado: cualquier otra cosa hace que
 * Clerk reintente durante días un aviso que nunca se va a procesar.
 */
export function clerkWebhookRoutes(deps: ClerkWebhookDeps): Router {
  const router = Router();

  // El cuerpo se lee en crudo: la firma es sobre los bytes exactos que llegaron.
  router.post('/', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    if (deps.secret === undefined) {
      res.status(503).json({
        error: 'WEBHOOK_NO_CONFIGURADO',
        message: 'Los avisos de Clerk no están configurados en este entorno.',
      });
      return;
    }

    const cuerpo: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const cabecera = (nombre: string) => req.header(nombre) ?? undefined;

    const valida = verifyWebhookSignature({
      secret: deps.secret,
      headers: {
        id: cabecera('svix-id'),
        timestamp: cabecera('svix-timestamp'),
        signature: cabecera('svix-signature'),
      },
      rawBody: cuerpo,
      ...(deps.now ? { now: deps.now } : {}),
    });
    if (!valida) throw new HttpError(401, 'La firma del aviso no es válida.', 'FIRMA_INVALIDA');

    let json: unknown;
    try {
      json = JSON.parse(cuerpo.toString('utf8'));
    } catch {
      throw badRequest('El aviso no es JSON.');
    }

    const evento = Evento.safeParse(json);
    if (!evento.success) throw badRequest('El aviso no tiene la forma esperada.');

    switch (evento.data.type) {
      case 'user.updated': {
        const usuario = UsuarioClerk.safeParse(evento.data.data);
        if (!usuario.success) throw badRequest('El aviso no describe un usuario.');

        const datos = usuario.data;
        const correo = datos.email_addresses.find(
          (direccion) => direccion.id === datos.primary_email_address_id,
        )?.email_address;
        // Sin correo principal no hay nada coherente que guardar: la cuenta de
        // Idealize se queda con el último que conoció.
        if (correo === undefined) break;

        const nombre =
          [datos.first_name, datos.last_name].filter(Boolean).join(' ').trim() ||
          datos.username?.trim() ||
          correo;

        try {
          await updateExternalUserProfile(deps.pool, {
            provider: 'clerk',
            subject: datos.id,
            email: correo,
            displayName: nombre,
          });
        } catch (error) {
          // El correo nuevo ya es de otra cuenta. Reintentar no lo arregla, así
          // que se registra para revisarlo a mano y se acepta el aviso.
          if (!(error instanceof DuplicateError)) throw error;
          console.warn('No se sincronizó un perfil de Clerk: el correo ya es de otra cuenta.');
        }
        break;
      }

      case 'user.deleted': {
        const borrado = UsuarioBorrado.safeParse(evento.data.data);
        if (!borrado.success) throw badRequest('El aviso no dice qué usuario se borró.');

        const usuario = await findUserByExternalIdentity(deps.pool, 'clerk', borrado.data.id);
        if (usuario !== null) {
          await recordAudit(deps.pool, {
            actorId: null,
            action: 'user.deleted_at_provider',
            entityType: 'user',
            entityId: usuario.id,
            detail: { via: 'clerk' },
          });
        }
        break;
      }

      default:
        break;
    }

    res.status(204).end();
  });

  return router;
}
