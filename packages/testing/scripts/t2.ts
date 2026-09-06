/**
 * T2 ApiTest (ID-24).
 *
 *   pnpm --filter @idealize/testing t2 -- --package api --app-module ../src/app.js
 *
 * Deriva la matriz de autorización desde la especificación aprobada, se la pasa
 * a T2 para que la escriba como suite de Supertest y **solo acepta los archivos
 * que cubren la matriz entera**. Un caso que falta no falla ni avisa: deja un
 * endpoint sin probar, y por eso la cobertura se cuenta contra la matriz en vez
 * de confiar en el agente.
 */
import { access, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { AnthropicTransport, CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import { ApiSpec, DiscoveryOutput } from '@idealize/schemas';
import {
  authorizationGaps,
  checkMatrixCoverage,
  deriveAuthorizationMatrix,
  formatCoverage,
  generateApiTests,
  nodeFileStore,
  resolveTestPath,
  summarizeMatrix,
} from '../src/index.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GOLDEN = join(REPO_ROOT, 'packages', 'agents', 'test', 'golden');

function argumento(nombre: string, porDefecto: string): string {
  const indice = process.argv.indexOf(`--${nombre}`);
  return indice === -1 ? porDefecto : (process.argv[indice + 1] ?? porDefecto);
}

async function leerGolden(carpeta: string, caseId: string): Promise<unknown> {
  return JSON.parse(
    await readFile(join(GOLDEN, carpeta, `${caseId}.output.json`), 'utf8'),
  ) as unknown;
}

async function existe(ruta: string): Promise<boolean> {
  try {
    await access(ruta);
    return true;
  } catch {
    return false;
  }
}

async function testsExistentes(packageDir: string): Promise<{ path: string; source: string }[]> {
  const dir = join(packageDir, 'test');
  let entradas: string[];
  try {
    entradas = await readdir(dir);
  } catch {
    return [];
  }

  return Promise.all(
    entradas
      .filter((nombre) => nombre.endsWith('.test.ts'))
      .map(async (nombre) => ({
        path: `test/${nombre}`,
        source: await readFile(join(dir, nombre), 'utf8'),
      })),
  );
}

async function main(): Promise<void> {
  const paquete = argumento('package', 'api');
  const appModule = argumento('app-module', '../src/app.js');
  const caseId = argumento('case', 'rotacion-soporte');
  const packageDir = join(REPO_ROOT, paquete === 'api' ? 'apps' : 'packages', paquete);

  const apiSpec = ApiSpec.parse(await leerGolden('a3', caseId));
  const discovery = DiscoveryOutput.parse(await leerGolden('a1', caseId));

  const huecos = authorizationGaps(apiSpec);
  if (huecos.length > 0) {
    console.error('La especificación tiene huecos que impiden probar la autorización:\n');
    for (const hueco of huecos) console.error(`  [${hueco.code}] ${hueco.message}`);
    console.error('\nCorrige la API antes de generar la suite: el problema no está en los tests.');
    process.exitCode = 1;
    return;
  }

  const matrix = deriveAuthorizationMatrix(apiSpec, discovery);
  console.log(summarizeMatrix(matrix));

  if (process.argv.includes('--dry-run')) {
    console.log('\nMatriz derivada (sin llamar al modelo):\n');
    for (const caso of matrix) {
      console.log(
        `  [${caso.id}] ${caso.method} ${caso.path} · ${caso.actor}${caso.role ? ` (${caso.role})` : ''} → ${caso.expectedStatus}`,
      );
      console.log(`      ${caso.reason}`);
    }
    return;
  }

  // Generar una suite que no puede importar la app es tirar tokens: el backend
  // de esta historia depende de ID-26 e ID-27, que todavía no existen.
  const entrada = join(packageDir, 'test', appModule);
  if (!(await existe(entrada))) {
    console.error(
      `\nNo existe ${entrada}: la app todavía no está.\n` +
        'Usa --dry-run para revisar la matriz, o --app-module para apuntar a la app real.',
    );
    process.exitCode = 1;
    return;
  }

  console.log(`\nGenerando la suite para ${paquete} (app en ${appModule})…\n`);

  const config = loadRouterConfig();
  const ledger = new CostLedger(randomUUID(), config.tokenBudgetPerRun);
  const router = new LlmRouter(new AnthropicTransport(), config, ledger);

  const propuesta = await generateApiTests(router, {
    apiSpec,
    discovery,
    appModule,
    matrix,
    existingTests: await testsExistentes(packageDir),
  });

  const cobertura = checkMatrixCoverage(matrix, propuesta.files);
  console.log(formatCoverage(cobertura));
  if (cobertura.unexpected.length > 0) {
    console.warn(`  casos citados que la matriz no tiene: ${cobertura.unexpected.join(', ')}`);
  }

  if (!cobertura.complete) {
    console.error('\nSuite rechazada: no recorre la matriz entera. No se escribió nada.');
    process.exitCode = 1;
    return;
  }

  for (const file of propuesta.files) {
    const ruta = resolveTestPath(packageDir, file.fileName);
    await nodeFileStore.write(ruta, file.source);
    console.log(`  escrito ${file.fileName}`);
  }

  if (propuesta.fixtureNotes.length > 0) {
    console.log('\nPreparación que la suite asume:');
    for (const nota of propuesta.fixtureNotes) console.log(`  - ${nota}`);
  }
  if (propuesta.notCovered.length > 0) {
    console.log('\nLo que T2 dejó fuera:');
    for (const nota of propuesta.notCovered) console.log(`  - ${nota}`);
  }

  console.log(`\n${ledger.formatBreakdown()}`);
}

await main();
