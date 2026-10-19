import type { z } from 'zod';
import { badRequest } from './errors.js';

/** Cuerpo validado, o 400 con el motivo. */
export function parseBody<T extends z.ZodType>(schema: T, cuerpo: unknown): z.infer<T> {
  const resultado = schema.safeParse(cuerpo);
  if (!resultado.success) {
    throw badRequest(
      resultado.error.issues
        .map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
        .join('; '),
    );
  }
  return resultado.data;
}
