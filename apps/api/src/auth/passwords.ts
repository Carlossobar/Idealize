import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derivar = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

/**
 * Hash de contraseñas con scrypt.
 *
 * scrypt viene en `node:crypto` y es una función deliberadamente cara en tiempo
 * y en memoria, que es lo que hace inviable probar contraseñas al por mayor.
 * No se usa SHA a secas: un hash rápido es exactamente lo contrario de lo que
 * se necesita acá.
 *
 * El formato guardado es `scrypt$<sal>$<hash>`, con la sal por contraseña, para
 * que dos personas con la misma clave no compartan hash y una tabla precalculada
 * no sirva de nada.
 */
const LONGITUD = 64;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12) {
    throw new Error('La contraseña debe tener al menos 12 caracteres.');
  }

  const sal = randomBytes(16);
  const derivada = await derivar(password, sal, LONGITUD);
  return `scrypt$${sal.toString('base64url')}$${derivada.toString('base64url')}`;
}

/**
 * Comprueba una contraseña contra su hash.
 *
 * La comparación es en tiempo constante: con `===`, el tiempo de respuesta
 * revela cuántos bytes coincidieron.
 */
export async function verifyPassword(password: string, almacenado: string): Promise<boolean> {
  const [algoritmo, salB64, hashB64] = almacenado.split('$');
  if (algoritmo !== 'scrypt' || salB64 === undefined || hashB64 === undefined) return false;

  const esperado = Buffer.from(hashB64, 'base64url');
  const derivada = await derivar(password, Buffer.from(salB64, 'base64url'), esperado.length);

  return esperado.length === derivada.length && timingSafeEqual(esperado, derivada);
}
