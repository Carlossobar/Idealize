/**
 * T1 UnitTest (ID-22).
 *
 *   pnpm --filter @idealize/testing t1 packages/agents/src/validators/rules.ts
 *
 * Pide a T1 los tests del módulo indicado y **solo escribe los que sobreviven
 * a la verificación**: pasar contra el código real y fallar contra cada mutante
 * que prometieron matar. Los rechazados se borran, con el motivo en pantalla.
 */
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { AnthropicTransport, CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import { generateTests, mutantsForFile, verifyGeneratedTest } from '../src/index.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Paquete al que pertenece un archivo `packages/<nombre>/...`. */
function packageDirOf(fileRelPath: string): string {
  const partes = fileRelPath.split('/');
  if (partes[0] !== 'packages' || partes[1] === undefined) {
    throw new Error(`"${fileRelPath}" no está dentro de packages/<nombre>/.`);
  }
  return join(REPO_ROOT, partes[0], partes[1]);
}

/** Tests existentes del paquete, para que T1 no duplique lo que ya está. */
async function testsExistentes(packageDir: string): Promise<{ path: string; source: string }[]> {
  const dir = join(packageDir, 'test');
  let entradas: string[];
  try {
    entradas = await readdir(dir);
  } catch {
    return [];
  }

  const archivos = entradas.filter((nombre) => nombre.endsWith('.test.ts'));
  return Promise.all(
    archivos.map(async (nombre) => ({
      path: `test/${nombre}`,
      source: await readFile(join(dir, nombre), 'utf8'),
    })),
  );
}

async function main(): Promise<void> {
  const objetivo = process.argv[2];
  if (objetivo === undefined) {
    console.error('Uso: pnpm t1 <ruta/al/modulo.ts> (relativa a la raíz del repo)');
    process.exitCode = 1;
    return;
  }

  const packageDir = packageDirOf(objetivo);
  const source = await readFile(join(REPO_ROOT, objetivo), 'utf8');
  const mutantes = mutantsForFile(objetivo);

  console.log(`T1 sobre ${objetivo}`);
  console.log(
    mutantes.length === 0
      ? '  sin mutantes en el catálogo para este archivo: los tests no se podrán aceptar\n'
      : `  ${mutantes.length} mutante(s) que los tests deberán matar\n`,
  );

  const config = loadRouterConfig();
  const ledger = new CostLedger(randomUUID(), config.tokenBudgetPerRun);
  const router = new LlmRouter(new AnthropicTransport(), config, ledger);

  const propuesta = await generateTests(router, {
    target: { path: objetivo, source },
    existingTests: await testsExistentes(packageDir),
  });

  let aceptados = 0;
  for (const file of propuesta.files) {
    console.log(`\n${file.fileName}`);
    console.log(`  cubre: ${file.covers.join('; ')}`);
    console.log(`  promete matar: ${file.killsMutants.join(', ') || 'nada'}`);

    const resultado = await verifyGeneratedTest({ repoRoot: REPO_ROOT, packageDir, file });
    console.log(`  ${resultado.accepted ? '✓ aceptado' : '✗ rechazado'}: ${resultado.reason}`);
    for (const outcome of resultado.outcomes) {
      console.log(`    ${outcome.killed ? 'mata' : 'SOBREVIVE'} ${outcome.mutantId}`);
    }
    if (resultado.accepted) aceptados += 1;
  }

  if (propuesta.notCovered.length > 0) {
    console.log('\nLo que T1 dejó fuera:');
    for (const nota of propuesta.notCovered) console.log(`  - ${nota}`);
  }

  console.log(`\n${aceptados} de ${propuesta.files.length} archivo(s) aceptado(s).`);
  console.log(`\n${ledger.formatBreakdown()}`);

  if (aceptados === 0) process.exitCode = 1;
}

await main();
