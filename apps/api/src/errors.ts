import type { NextFunction, Request, Response } from 'express';
import { OptimisticLockError, DuplicateError, NotFoundError } from '@idealize/db';
import { InvalidSessionError } from './auth/session.js';
import { OidcError } from './auth/oidc.js';
import { DocumentError } from './documents/extract.js';
import { LinkError } from './links/read-link.js';

/** Error con estado HTTP explícito. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const unauthorized = (mensaje = 'Necesitas iniciar sesión.'): HttpError =>
  new HttpError(401, mensaje, 'SIN_IDENTIDAD');

export const forbidden = (mensaje: string): HttpError => new HttpError(403, mensaje, 'SIN_PERMISO');

/**
 * Para un recurso que existe pero que quien pregunta no puede ver.
 *
 * Responder 403 ahí confirmaría que el recurso existe, y esa confirmación es
 * en sí una fuga: permite descubrir qué proyectos hay probando identificadores.
 */
export const notFound = (mensaje = 'No existe, o no tienes acceso.'): HttpError =>
  new HttpError(404, mensaje, 'NO_ENCONTRADO');

export const badRequest = (mensaje: string): HttpError =>
  new HttpError(400, mensaje, 'ENTRADA_INVALIDA');

/** El recurso existe, pero no está en el estado que la acción necesita. */
export const conflict = (mensaje: string, code: string): HttpError =>
  new HttpError(409, mensaje, code);

export const unavailable = (mensaje: string, code: string): HttpError =>
  new HttpError(503, mensaje, code);

/**
 * Traduce los errores del dominio a respuestas HTTP.
 *
 * Va al final de la cadena de middlewares. Nunca deja escapar el mensaje de un
 * error inesperado al cliente: eso filtra rutas de archivos, consultas SQL y
 * versiones de librerías.
 */
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.code, message: error.message });
    return;
  }

  if (error instanceof InvalidSessionError) {
    res.status(401).json({ error: 'SESION_INVALIDA', message: 'Tu sesión no es válida.' });
    return;
  }

  if (error instanceof OidcError) {
    // El detalle se registra pero no se devuelve: decirle a quien lo intenta
    // qué parte de la validación falló le enseña cómo acercarse.
    console.warn('Inicio de sesión federado rechazado:', error.reason);
    res.status(401).json({
      error: 'SSO_RECHAZADO',
      message: 'No se pudo completar el inicio de sesión con el proveedor.',
    });
    return;
  }

  if (error instanceof DocumentError) {
    res.status(400).json({ error: 'DOCUMENTO_INVALIDO', message: error.message });
    return;
  }

  if (error instanceof LinkError) {
    res.status(422).json({ error: 'ENLACE_ILEGIBLE', message: error.message });
    return;
  }

  // Lo lanza express.raw cuando el cuerpo pasa el límite de la ruta.
  if ((error as { type?: string } | null)?.type === 'entity.too.large') {
    res.status(413).json({
      error: 'ARCHIVO_DEMASIADO_GRANDE',
      message: 'El archivo pasa el máximo de 10 MB.',
    });
    return;
  }

  if (error instanceof OptimisticLockError) {
    res.status(409).json({ error: 'CONFLICTO_DE_VERSION', message: error.message });
    return;
  }

  if (error instanceof DuplicateError) {
    res.status(409).json({ error: 'DUPLICADO', message: error.message });
    return;
  }

  if (error instanceof NotFoundError) {
    res.status(404).json({ error: 'NO_ENCONTRADO', message: 'No existe, o no tienes acceso.' });
    return;
  }

  console.error('Error no controlado:', error);
  res.status(500).json({ error: 'ERROR_INTERNO', message: 'Algo falló de nuestro lado.' });
}
