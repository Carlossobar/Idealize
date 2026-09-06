import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative } from 'node:path';
import { mkdir } from 'node:fs/promises';
import type { Mutant } from './mutants.js';

/** Resultado de correr un comando: lo único que interesa es si pasó. */
export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (args: {
  command: string;
  args: readonly string[];
  cwd: string;
}) => Promise<CommandResult>;

/** Puerto de disco, para que el verificador se pueda probar sin tocar el repo. */
export interface FileStore {
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export const nodeFileStore: FileStore = {
  async read(path) {
    return readFile(path, 'utf8');
  },
  async write(path, content) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, 'utf8');
  },
  async remove(path) {
    await rm(path, { force: true });
  },
};

/** Ejecuta un comando real y nunca lanza: el código de salida es el dato. */
export const nodeCommandRunner: CommandRunner = ({ command, args, cwd }) =>
  new Promise((resolve) => {
    execFile(command, [...args], { cwd, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code =
        error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
      resolve({ code, stdout, stderr });
    });
  });

/** El texto del mutante no está, o está más de una vez: el catálogo quedó viejo. */
export class MutantNotApplicableError extends Error {
  constructor(
    readonly mutant: Mutant,
    readonly occurrences: number,
  ) {
    super(
      occurrences === 0
        ? `El mutante "${mutant.id}" ya no encuentra su texto en ${mutant.file}: el catálogo quedó desactualizado.`
        : `El mutante "${mutant.id}" encuentra su texto ${occurrences} veces en ${mutant.file}: no es un cambio único.`,
    );
    this.name = 'MutantNotApplicableError';
  }
}

/** T1 no tiene permiso de escritura sobre `src/`. */
export class WriteOutsideTestsError extends Error {
  constructor(readonly fileName: string) {
    super(
      `T1 intentó escribir en "${fileName}". Solo puede crear archivos dentro de test/: ` +
        'un agente que arregla el código para que sus tests pasen no está probando nada.',
    );
    this.name = 'WriteOutsideTestsError';
  }
}

/**
 * Ruta absoluta de un archivo que T1 propuso, o error si se sale de `test/`.
 *
 * Comprueba la ruta ya normalizada, no la cadena: `test/../src/x.test.ts`
 * también apunta a `src/`.
 */
export function resolveTestPath(packageDir: string, fileName: string): string {
  if (isAbsolute(fileName)) throw new WriteOutsideTestsError(fileName);

  const normalizada = normalize(fileName);
  if (!normalizada.startsWith(`test${sep()}`) || !normalizada.endsWith('.test.ts')) {
    throw new WriteOutsideTestsError(fileName);
  }

  const absoluta = join(packageDir, normalizada);
  const dentro = relative(packageDir, absoluta);
  if (dentro.startsWith('..')) throw new WriteOutsideTestsError(fileName);

  return absoluta;
}

function sep(): string {
  return join('a', 'b').slice(1, 2);
}

/**
 * Aplica el mutante, ejecuta `accion` y restaura el archivo pase lo que pase.
 *
 * El original se guarda en memoria antes de tocar nada: si el proceso muere a
 * mitad, el `finally` no corre, así que el verificador nunca deja el repo roto
 * salvo por una muerte dura, y eso se recupera con `git checkout`.
 */
export async function withMutant<T>(
  args: { repoRoot: string; mutant: Mutant; files: FileStore },
  accion: () => Promise<T>,
): Promise<T> {
  const { repoRoot, mutant, files } = args;
  const ruta = join(repoRoot, mutant.file);
  const original = await files.read(ruta);

  const apariciones = original.split(mutant.find).length - 1;
  if (apariciones !== 1) throw new MutantNotApplicableError(mutant, apariciones);

  await files.write(ruta, original.replace(mutant.find, mutant.replace));
  try {
    return await accion();
  } finally {
    await files.write(ruta, original);
  }
}
