/**
 * Comparación estructural entre una salida y su snapshot.
 *
 * Dos corridas del mismo modelo con el mismo prompt no devuelven el mismo
 * texto, así que comparar carácter a carácter convertiría el runner en una
 * alarma que suena siempre y que nadie mira. Lo que sí debe mantenerse estable
 * es la **forma**: qué entidades existen, qué endpoints, qué los conecta,
 * cuántos requisitos hay, qué tipos y qué roles. Una regresión de prompt se ve
 * ahí, no en el adjetivo que eligió el modelo.
 */

export type DifferenceKind = 'id-faltante' | 'id-nuevo' | 'conteo' | 'valor';

export interface Difference {
  kind: DifferenceKind;
  /** Ruta dentro del objeto, p. ej. `endpoints[crear-turno].method`. */
  path: string;
  expected?: unknown;
  actual?: unknown;
}

/**
 * Campos de redacción libre. De un array de prosa se compara cuántos elementos
 * trae —que el modelo pase de cinco requisitos a uno sí es una regresión—, y
 * del texto en sí, nada.
 */
export const PROSE_FIELDS: ReadonlySet<string> = new Set([
  'acceptanceCriteria',
  'action',
  'assumptions',
  'authorizationRule',
  'bodyShape',
  'context',
  'currentWorkarounds',
  'deferredCapabilities',
  'description',
  'expectedBehavior',
  'fallbackAssumption',
  'goals',
  'includedCapabilities',
  'label',
  'message',
  'metric',
  'name',
  'outOfScope',
  'painPoints',
  'purpose',
  'question',
  'rationale',
  'requestBodyShape',
  'scenario',
  'statement',
  'suggestedAnswers',
  'suggestedFix',
  'summary',
  'systemResponse',
  'target',
  'trigger',
]);

/** Campos que varían entre corridas sin que eso signifique nada. */
export const VOLATILE_FIELDS: ReadonlySet<string> = new Set(['confidence']);

export interface DiffOptions {
  /** Claves adicionales a ignorar por completo. */
  ignore?: readonly string[];
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

/** Id del elemento si el array es una colección identificada. */
function idDe(valor: unknown): string | null {
  if (!esObjeto(valor)) return null;
  const id = valor['id'];
  return typeof id === 'string' ? id : null;
}

function unir(path: string, clave: string): string {
  return path === '' ? clave : `${path}.${clave}`;
}

export function diffStructural(
  expected: unknown,
  actual: unknown,
  options: DiffOptions = {},
): Difference[] {
  const ignoradas = new Set([...VOLATILE_FIELDS, ...(options.ignore ?? [])]);
  const diferencias: Difference[] = [];
  recorrer(expected, actual, '', diferencias, ignoradas);
  return diferencias;
}

function recorrer(
  expected: unknown,
  actual: unknown,
  path: string,
  out: Difference[],
  ignoradas: ReadonlySet<string>,
): void {
  if (Array.isArray(expected) && Array.isArray(actual)) {
    compararArrays(expected, actual, path, out, ignoradas);
    return;
  }

  if (esObjeto(expected) && esObjeto(actual)) {
    for (const clave of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      if (ignoradas.has(clave)) continue;

      const izquierda = expected[clave];
      const derecha = actual[clave];

      if (PROSE_FIELDS.has(clave)) {
        // De la prosa solo interesa cuánta hay.
        if (Array.isArray(izquierda) && Array.isArray(derecha)) {
          if (izquierda.length !== derecha.length) {
            out.push({
              kind: 'conteo',
              path: unir(path, clave),
              expected: izquierda.length,
              actual: derecha.length,
            });
          }
        }
        continue;
      }

      recorrer(izquierda, derecha, unir(path, clave), out, ignoradas);
    }
    return;
  }

  if (expected !== actual) {
    out.push({ kind: 'valor', path, expected, actual });
  }
}

function compararArrays(
  expected: readonly unknown[],
  actual: readonly unknown[],
  path: string,
  out: Difference[],
  ignoradas: ReadonlySet<string>,
): void {
  const conIds = expected.every((item) => idDe(item) !== null);

  if (!conIds || !actual.every((item) => idDe(item) !== null)) {
    if (expected.length !== actual.length) {
      out.push({ kind: 'conteo', path, expected: expected.length, actual: actual.length });
    }
    return;
  }

  const esperados = new Map(expected.map((item) => [idDe(item)!, item]));
  const actuales = new Map(actual.map((item) => [idDe(item)!, item]));

  for (const [id, item] of esperados) {
    const encontrado = actuales.get(id);
    if (encontrado === undefined) {
      out.push({ kind: 'id-faltante', path: `${path}[${id}]` });
      continue;
    }
    recorrer(item, encontrado, `${path}[${id}]`, out, ignoradas);
  }

  for (const id of actuales.keys()) {
    if (!esperados.has(id)) out.push({ kind: 'id-nuevo', path: `${path}[${id}]` });
  }
}

const ETIQUETA: Record<DifferenceKind, string> = {
  'id-faltante': 'falta',
  'id-nuevo': 'nuevo',
  conteo: 'conteo',
  valor: 'valor',
};

/** Diferencias en texto, listas para el log del runner. */
export function formatDifferences(diferencias: readonly Difference[]): string {
  if (diferencias.length === 0) return '  sin diferencias estructurales';

  return diferencias
    .map((diferencia) => {
      const etiqueta = ETIQUETA[diferencia.kind].padEnd(8);
      if (diferencia.kind === 'id-faltante') return `  ${etiqueta} ${diferencia.path}`;
      if (diferencia.kind === 'id-nuevo') return `  ${etiqueta} ${diferencia.path}`;
      return `  ${etiqueta} ${diferencia.path}: ${JSON.stringify(diferencia.expected)} → ${JSON.stringify(diferencia.actual)}`;
    })
    .join('\n');
}
