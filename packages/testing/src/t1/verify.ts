import { join } from 'node:path';
import type { GeneratedTest } from '@idealize/schemas';
import { mutantById, type Mutant } from './mutants.js';
import {
  nodeCommandRunner,
  nodeFileStore,
  resolveTestPath,
  withMutant,
  type CommandRunner,
  type FileStore,
} from './sandbox.js';

export interface MutantOutcome {
  mutantId: string;
  /** `true` si el test falló con el mutante puesto, que es lo deseable. */
  killed: boolean;
  /** Salida del corredor cuando el mutante sobrevivió, para poder mirarla. */
  output: string | null;
}

export interface VerificationResult {
  fileName: string;
  accepted: boolean;
  /** Por qué se aceptó o se rechazó, en una frase. */
  reason: string;
  passedOnOriginal: boolean;
  outcomes: MutantOutcome[];
}

export interface VerifyOptions {
  repoRoot: string;
  /** Paquete donde vive el test, p. ej. `<repo>/packages/agents`. */
  packageDir: string;
  file: GeneratedTest;
  /** Mutantes que el archivo promete matar. Por defecto, los que declara. */
  mutants?: readonly Mutant[];
  files?: FileStore;
  run?: CommandRunner;
  /** Deja el archivo en disco aunque se rechace. Útil para inspeccionarlo. */
  keepOnFailure?: boolean;
}

/**
 * Acepta un test generado solo si demuestra que sirve.
 *
 * Dos condiciones, en este orden: pasa contra el código real —si no, es un test
 * roto, no un hallazgo— y falla contra **cada** mutante que prometió matar. Un
 * test que sigue verde con la invariante desactivada no prueba esa invariante,
 * y aceptarlo sería peor que no tenerlo: da cobertura falsa.
 *
 * Un archivo rechazado se borra. T1 no deja tests que no cumplen su promesa.
 */
export async function verifyGeneratedTest(options: VerifyOptions): Promise<VerificationResult> {
  const {
    repoRoot,
    packageDir,
    file,
    files = nodeFileStore,
    run = nodeCommandRunner,
    keepOnFailure = false,
  } = options;

  const mutantes = options.mutants ?? resolverMutantes(file);
  const ruta = resolveTestPath(packageDir, file.fileName);
  const relativa = file.fileName;

  await files.write(ruta, file.source);

  const rechazar = async (reason: string, extra: Partial<VerificationResult> = {}) => {
    if (!keepOnFailure) await files.remove(ruta);
    return {
      fileName: file.fileName,
      accepted: false,
      reason,
      passedOnOriginal: false,
      outcomes: [],
      ...extra,
    } satisfies VerificationResult;
  };

  const enOriginal = await correr(run, packageDir, relativa);
  if (enOriginal.code !== 0) {
    return rechazar('El test no pasa contra el código real.', {
      passedOnOriginal: false,
    });
  }

  if (mutantes.length === 0) {
    return rechazar(
      'El test no promete matar ningún mutante: no hay forma de saber si comprueba algo.',
      { passedOnOriginal: true },
    );
  }

  const outcomes: MutantOutcome[] = [];
  for (const mutant of mutantes) {
    const resultado = await withMutant({ repoRoot, mutant, files }, () =>
      correr(run, packageDir, relativa),
    );
    outcomes.push({
      mutantId: mutant.id,
      killed: resultado.code !== 0,
      output: resultado.code === 0 ? `${resultado.stdout}\n${resultado.stderr}`.trim() : null,
    });
  }

  const sobrevivientes = outcomes.filter((outcome) => !outcome.killed);
  if (sobrevivientes.length > 0) {
    return rechazar(
      `El test sigue pasando con ${sobrevivientes.map((o) => o.mutantId).join(', ')} activo(s): no comprueba lo que promete.`,
      { passedOnOriginal: true, outcomes },
    );
  }

  return {
    fileName: file.fileName,
    accepted: true,
    reason: `Pasa contra el código real y mata ${outcomes.length} mutante(s).`,
    passedOnOriginal: true,
    outcomes,
  };
}

function resolverMutantes(file: GeneratedTest): Mutant[] {
  return file.killsMutants
    .map((id) => mutantById(id))
    .filter((mutant): mutant is Mutant => mutant !== undefined);
}

function correr(run: CommandRunner, packageDir: string, testFile: string) {
  return run({
    command: 'pnpm',
    args: ['exec', 'vitest', 'run', testFile],
    cwd: packageDir,
  });
}

/** Ruta del paquete dentro del monorepo, para el verificador. */
export function packageDirFor(repoRoot: string, packageName: string): string {
  return join(repoRoot, 'packages', packageName);
}
