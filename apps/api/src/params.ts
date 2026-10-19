import type { Request } from 'express';
import { badRequest } from './errors.js';

/**
 * Parámetro de ruta como un único valor.
 *
 * Express tipa `req.params` como `string | string[]` porque una ruta con
 * comodines puede capturar varios segmentos. En las nuestras siempre es uno, y
 * si llegara un arreglo sería una petición malformada: se rechaza en vez de
 * quedarse con el primero, porque quedarse con el primero es justo la clase de
 * atajo con el que se cuelan identificadores inesperados.
 */
export function pathParam(req: Request, nombre: string): string {
  const valor = req.params[nombre];

  if (typeof valor === 'string' && valor !== '') return valor;
  if (valor === undefined) {
    throw new Error(`La ruta no declara el parámetro "${nombre}".`);
  }
  throw badRequest(`El parámetro "${nombre}" llegó repetido.`);
}
