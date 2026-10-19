/**
 * Otra persona modificó la fila entre que la leíste y la guardaste.
 *
 * Es la mitad útil del bloqueo optimista: sin esto la segunda escritura pisa a
 * la primera en silencio y nadie se entera de que perdió su trabajo. La API la
 * traduce a un 409.
 */
export class OptimisticLockError extends Error {
  constructor(
    readonly entity: string,
    readonly id: string,
    readonly expectedVersion: number,
  ) {
    super(
      `${entity} ${id} cambió desde que lo leíste (esperabas la versión ${expectedVersion}). ` +
        'Vuelve a cargarlo antes de guardar.',
    );
    this.name = 'OptimisticLockError';
  }
}

/** La fila no existe, o quien pregunta no tiene derecho a saber que existe. */
export class NotFoundError extends Error {
  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super(`No existe ${entity} ${id}.`);
    this.name = 'NotFoundError';
  }
}

/** Violación de una restricción única de la base, traducida a algo legible. */
export class DuplicateError extends Error {
  constructor(
    readonly entity: string,
    readonly detail: string,
  ) {
    super(`Ya existe ${entity}: ${detail}`);
    this.name = 'DuplicateError';
  }
}

/** Código de violación de unicidad de Postgres. */
const UNIQUE_VIOLATION = '23505';

export function esViolacionDeUnicidad(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === UNIQUE_VIOLATION
  );
}
