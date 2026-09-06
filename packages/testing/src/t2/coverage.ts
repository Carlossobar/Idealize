import type { AuthorizationCase, GeneratedTest } from '@idealize/schemas';

export interface CoverageResult {
  /** Ids de la matriz que aparecen en la suite. */
  covered: string[];
  /** Casos que ningún archivo cubre. Cada uno es un agujero sin probar. */
  missing: AuthorizationCase[];
  /** Ids citados por la suite que la matriz no contiene. */
  unexpected: string[];
  complete: boolean;
}

/**
 * Comprueba que la suite generada recorre la matriz entera.
 *
 * Es el equivalente para T2 de lo que los mutantes son para T1: la garantía de
 * que el agente no "resumió" el trabajo. Un caso que falta no falla, no avisa y
 * no se nota — simplemente deja un endpoint sin probar—, así que la única
 * forma de detectarlo es contarlos contra la matriz, que es determinista.
 *
 * El vínculo es el id del caso entre corchetes en el nombre del `it`, que el
 * prompt exige y esto verifica.
 */
export function checkMatrixCoverage(
  matrix: readonly AuthorizationCase[],
  files: readonly GeneratedTest[],
): CoverageResult {
  const fuente = files.map((file) => file.source).join('\n');
  const citados = new Set([...fuente.matchAll(/\[([a-z0-9][a-z0-9-]*)\]/g)].map((m) => m[1]!));

  const covered: string[] = [];
  const missing: AuthorizationCase[] = [];
  for (const caso of matrix) {
    if (citados.has(caso.id)) covered.push(caso.id);
    else missing.push(caso);
  }

  const esperados = new Set(matrix.map((caso) => caso.id));
  const unexpected = [...citados].filter((id) => !esperados.has(id));

  return { covered, missing, unexpected, complete: missing.length === 0 };
}

/** Explicación de por qué se rechaza una suite incompleta. */
export function formatCoverage(result: CoverageResult): string {
  if (result.complete) {
    return `  cubre los ${result.covered.length} casos de la matriz`;
  }

  return [
    `  faltan ${result.missing.length} de ${result.covered.length + result.missing.length} casos:`,
    ...result.missing.map((caso) => `    ${caso.id} → esperaba ${caso.expectedStatus}`),
  ].join('\n');
}
