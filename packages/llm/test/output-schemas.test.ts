import { describe, expect, it } from 'vitest';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { AGENT_CONTRACTS } from '@idealize/schemas';

/**
 * Objetos del JSON Schema enviado al modelo que no admiten ninguna propiedad.
 * Con la salida restringida al schema, el modelo solo puede escribir `{}` ahí.
 */
function objetosVacios(nodo: unknown, ruta = '$'): string[] {
  if (Array.isArray(nodo)) return nodo.flatMap((hijo, i) => objetosVacios(hijo, `${ruta}[${i}]`));
  if (nodo === null || typeof nodo !== 'object') return [];

  const objeto = nodo as Record<string, unknown>;
  const propias =
    objeto['type'] === 'object' &&
    objeto['additionalProperties'] === false &&
    Object.keys((objeto['properties'] as object | undefined) ?? {}).length === 0
      ? [ruta]
      : [];
  return [
    ...propias,
    ...Object.entries(objeto).flatMap(([clave, hijo]) => objetosVacios(hijo, `${ruta}.${clave}`)),
  ];
}

describe('schemas de salida que viajan al modelo', () => {
  // Un `z.record` con claves de enum sale como `properties: {}` con
  // `additionalProperties: false`: A5 devolvió `projectScores: {}` dos veces
  // seguidas en la corrida de punta a punta (ID-203).
  it.each(Object.values(AGENT_CONTRACTS).map((contract) => [contract.id, contract] as const))(
    '%s no tiene objetos que solo admitan {}',
    (_id, contract) => {
      expect(objetosVacios(zodOutputFormat(contract.output as never).schema)).toEqual([]);
    },
  );
});
