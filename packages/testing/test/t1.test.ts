import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GeneratedTest } from '@idealize/schemas';
import {
  MUTANTS,
  MutantNotApplicableError,
  WriteOutsideTestsError,
  mutantById,
  mutantsForFile,
  resolveTestPath,
  t1UnitTest,
  verifyGeneratedTest,
  withMutant,
  type CommandRunner,
  type FileStore,
  type Mutant,
} from '../src/index.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PAQUETE = join(REPO_ROOT, 'packages', 'agents');

/** Disco en memoria, sembrado con el contenido inicial de cada archivo. */
function memoria(inicial: Record<string, string> = {}) {
  const archivos = new Map(Object.entries(inicial));
  const store: FileStore = {
    async read(path) {
      const contenido = archivos.get(path);
      if (contenido === undefined) throw new Error(`No existe ${path}`);
      return contenido;
    },
    async write(path, content) {
      archivos.set(path, content);
    },
    async remove(path) {
      archivos.delete(path);
    },
  };
  return { store, archivos };
}

const MUTANTE: Mutant = {
  id: 'ejemplo',
  file: 'packages/agents/src/x.ts',
  find: 'severity: "error"',
  replace: 'severity: "warning"',
  description: 'Degrada la severidad',
  hint: 'Un test que afirme la severidad',
};

const RUTA_MUTADA = join(REPO_ROOT, MUTANTE.file);

const archivo = (overrides: Partial<GeneratedTest> = {}): GeneratedTest => ({
  fileName: 'test/generado.test.ts',
  source: 'import { it } from "vitest";\nit("algo", () => {});\n',
  covers: ['la severidad del hallazgo'],
  killsMutants: [],
  rationale: 'Cubre el caso que el mutante rompe',
  ...overrides,
});

describe('T1 solo escribe bajo test/', () => {
  it('acepta una ruta dentro de test/', () => {
    expect(resolveTestPath(PAQUETE, 'test/reglas.test.ts')).toBe(
      join(PAQUETE, 'test', 'reglas.test.ts'),
    );
  });

  it('rechaza escribir en src/', () => {
    expect(() => resolveTestPath(PAQUETE, 'src/reglas.ts')).toThrow(WriteOutsideTestsError);
  });

  it('rechaza salir de test/ dando un rodeo', () => {
    expect(() => resolveTestPath(PAQUETE, 'test/../src/reglas.test.ts')).toThrow(
      WriteOutsideTestsError,
    );
  });

  it('rechaza una ruta absoluta', () => {
    expect(() => resolveTestPath(PAQUETE, '/etc/passwd.test.ts')).toThrow(WriteOutsideTestsError);
  });

  it('rechaza un archivo que no es un test', () => {
    expect(() => resolveTestPath(PAQUETE, 'test/ayudas.ts')).toThrow(WriteOutsideTestsError);
  });
});

describe('aplicación de un mutante', () => {
  it('deja el archivo mutado mientras dura la acción', async () => {
    const { store, archivos } = memoria({ [RUTA_MUTADA]: 'const a = { severity: "error" };' });

    await withMutant({ repoRoot: REPO_ROOT, mutant: MUTANTE, files: store }, async () => {
      expect(archivos.get(RUTA_MUTADA)).toContain('warning');
    });
  });

  it('restaura el archivo original al terminar', async () => {
    const original = 'const a = { severity: "error" };';
    const { store, archivos } = memoria({ [RUTA_MUTADA]: original });

    await withMutant({ repoRoot: REPO_ROOT, mutant: MUTANTE, files: store }, async () => {});
    expect(archivos.get(RUTA_MUTADA)).toBe(original);
  });

  it('restaura el original aunque la acción falle', async () => {
    const original = 'const a = { severity: "error" };';
    const { store, archivos } = memoria({ [RUTA_MUTADA]: original });

    await expect(
      withMutant({ repoRoot: REPO_ROOT, mutant: MUTANTE, files: store }, async () => {
        throw new Error('la suite explotó');
      }),
    ).rejects.toThrow('la suite explotó');

    expect(archivos.get(RUTA_MUTADA)).toBe(original);
  });

  it('falla si el texto del mutante ya no está', async () => {
    const { store } = memoria({ [RUTA_MUTADA]: 'const a = { severity: "warning" };' });
    await expect(
      withMutant({ repoRoot: REPO_ROOT, mutant: MUTANTE, files: store }, async () => {}),
    ).rejects.toThrow(MutantNotApplicableError);
  });

  it('falla si el texto aparece más de una vez: no sería un cambio único', async () => {
    const { store } = memoria({
      [RUTA_MUTADA]: 'severity: "error"\nseverity: "error"',
    });
    await expect(
      withMutant({ repoRoot: REPO_ROOT, mutant: MUTANTE, files: store }, async () => {}),
    ).rejects.toThrow(/dos|2 veces/);
  });
});

/**
 * El corredor falso decide como decidiría vitest: el test "falla" cuando el
 * archivo bajo prueba está mutado, que es justo lo que debe pasar.
 */
function corredor(archivos: Map<string, string>, opciones: { matan?: boolean } = {}): CommandRunner {
  return async () => {
    const contenido = archivos.get(RUTA_MUTADA) ?? '';
    const mutado = contenido.includes(MUTANTE.replace);
    const falla = mutado && (opciones.matan ?? true);
    return { code: falla ? 1 : 0, stdout: falla ? 'FAIL' : 'PASS', stderr: '' };
  };
}

describe('verificación contra un build roto', () => {
  const base = () => memoria({ [RUTA_MUTADA]: 'const a = { severity: "error" };' });

  it('acepta un test que pasa contra el código real y mata el mutante', async () => {
    const { store, archivos } = base();
    const resultado = await verifyGeneratedTest({
      repoRoot: REPO_ROOT,
      packageDir: PAQUETE,
      file: archivo({ killsMutants: ['ejemplo'] }),
      mutants: [MUTANTE],
      files: store,
      run: corredor(archivos),
    });

    expect(resultado.accepted).toBe(true);
    expect(resultado.outcomes).toEqual([{ mutantId: 'ejemplo', killed: true, output: null }]);
    expect(archivos.has(join(PAQUETE, 'test', 'generado.test.ts'))).toBe(true);
  });

  it('rechaza y borra un test que sobrevive al mutante', async () => {
    const { store, archivos } = base();
    const resultado = await verifyGeneratedTest({
      repoRoot: REPO_ROOT,
      packageDir: PAQUETE,
      file: archivo({ killsMutants: ['ejemplo'] }),
      mutants: [MUTANTE],
      files: store,
      run: corredor(archivos, { matan: false }),
    });

    expect(resultado.accepted).toBe(false);
    expect(resultado.reason).toContain('no comprueba lo que promete');
    expect(archivos.has(join(PAQUETE, 'test', 'generado.test.ts'))).toBe(false);
  });

  it('rechaza un test que no pasa contra el código real', async () => {
    const { store } = base();
    const resultado = await verifyGeneratedTest({
      repoRoot: REPO_ROOT,
      packageDir: PAQUETE,
      file: archivo({ killsMutants: ['ejemplo'] }),
      mutants: [MUTANTE],
      files: store,
      run: async () => ({ code: 1, stdout: 'FAIL', stderr: '' }),
    });

    expect(resultado.accepted).toBe(false);
    expect(resultado.reason).toContain('no pasa contra el código real');
  });

  it('rechaza un test que no promete matar nada', async () => {
    const { store, archivos } = base();
    const resultado = await verifyGeneratedTest({
      repoRoot: REPO_ROOT,
      packageDir: PAQUETE,
      file: archivo(),
      files: store,
      run: corredor(archivos),
    });

    expect(resultado.accepted).toBe(false);
    expect(resultado.reason).toContain('no promete matar ningún mutante');
  });

  it('deja el archivo en disco si se lo pide explícitamente', async () => {
    const { store, archivos } = base();
    await verifyGeneratedTest({
      repoRoot: REPO_ROOT,
      packageDir: PAQUETE,
      file: archivo({ killsMutants: ['ejemplo'] }),
      mutants: [MUTANTE],
      files: store,
      run: corredor(archivos, { matan: false }),
      keepOnFailure: true,
    });

    expect(archivos.has(join(PAQUETE, 'test', 'generado.test.ts'))).toBe(true);
  });

  it('nunca deja el código de producción mutado', async () => {
    const original = 'const a = { severity: "error" };';
    const { store, archivos } = memoria({ [RUTA_MUTADA]: original });

    await verifyGeneratedTest({
      repoRoot: REPO_ROOT,
      packageDir: PAQUETE,
      file: archivo({ killsMutants: ['ejemplo'] }),
      mutants: [MUTANTE],
      files: store,
      run: corredor(archivos),
    });

    expect(archivos.get(RUTA_MUTADA)).toBe(original);
  });
});

/**
 * El catálogo se compara contra el repositorio real: un mutante cuyo texto ya
 * no existe es un mutante que nunca va a matar a nadie, y el verificador lo
 * descubriría tarde y en medio de una corrida con la API.
 */
describe('catálogo de mutantes', () => {
  it('cada mutante apunta a un texto que aparece exactamente una vez', async () => {
    for (const mutant of MUTANTS) {
      const contenido = await readFile(join(REPO_ROOT, mutant.file), 'utf8');
      const apariciones = contenido.split(mutant.find).length - 1;
      expect(apariciones, `${mutant.id} en ${mutant.file}`).toBe(1);
    }
  });

  it('cambia el código: ningún mutante es una operación nula', () => {
    for (const mutant of MUTANTS) {
      expect(mutant.find, mutant.id).not.toBe(mutant.replace);
    }
  });

  it('los ids son únicos y en kebab-case', () => {
    const ids = MUTANTS.map((mutant) => mutant.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('cubre las invariantes que sostienen el sistema', () => {
    const archivos = new Set(MUTANTS.map((mutant) => mutant.file));
    expect(archivos).toContain('packages/agents/src/validators/rules.ts');
    expect(archivos).toContain('packages/graph/src/nodes.ts');
    expect(archivos).toContain('packages/schemas/src/discovery.ts');
    expect(archivos).toContain('packages/llm/src/ledger.ts');
  });

  it('se puede buscar por archivo y por id', () => {
    expect(mutantsForFile('packages/graph/src/nodes.ts').length).toBeGreaterThan(0);
    expect(mutantById('grafo-reintentos-sin-tope')?.file).toBe('packages/graph/src/nodes.ts');
    expect(mutantById('no-existe')).toBeUndefined();
  });
});

describe('prompt de T1', () => {
  it('le muestra los mutantes que debe matar', () => {
    const input = t1UnitTest.buildInput({
      target: { path: 'packages/graph/src/nodes.ts', source: 'export const X = 1;' },
    });
    const contenido = t1UnitTest.renderUserContent(input);

    expect(contenido).toContain('grafo-reintentos-sin-tope');
    expect(contenido).toContain('Lo mata:');
  });

  it('le muestra los tests que ya existen para que no los duplique', () => {
    const input = t1UnitTest.buildInput({
      target: { path: 'packages/graph/src/nodes.ts', source: 'export const X = 1;' },
      existingTests: [{ path: 'test/graph.test.ts', source: 'it("ya existe", () => {});' }],
    });
    expect(t1UnitTest.renderUserContent(input)).toContain('ya existe');
  });

  it('deja dicho que no puede tocar src/', () => {
    expect(t1UnitTest.stablePrefix).toContain('No tienes permiso de escritura sobre');
  });
});
