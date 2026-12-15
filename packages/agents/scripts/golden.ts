/**
 * Runner de regresión del golden set (ID-21).
 *
 *   pnpm --filter @idealize/agents golden           # compara contra los snapshots
 *   pnpm --filter @idealize/agents golden --update  # graba las salidas como nuevos snapshots
 *
 * Gasta presupuesto de verdad: manda cuatro lotes —uno por etapa, con una
 * petición por caso— contra la Batch API, que cobra la mitad. Por eso no corre
 * en CI en cada push; se corre a mano al tocar un prompt, que es exactamente
 * cuando las regresiones aparecen.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { AnthropicBatchTransport, CostLedger, loadRouterConfig } from '@idealize/llm';
import {
  esRegresion,
  formatDifferences,
  runGoldenSet,
  type GoldenCase,
  type GoldenSnapshots,
  type StageResult,
} from '../src/index.js';

import rotacionInput from '../test/golden/a1/rotacion-soporte.input.json' with { type: 'json' };
import tallerInput from '../test/golden/a1/taller-repuestos.input.json' with { type: 'json' };
import reservasInput from '../test/golden/a1/reservas-salas-estudio.input.json' with { type: 'json' };
import colacionesInput from '../test/golden/a1/pedidos-colaciones.input.json' with { type: 'json' };
import voluntariadoInput from '../test/golden/a1/voluntariado-ong.input.json' with { type: 'json' };
import a1Rotacion from '../test/golden/a1/rotacion-soporte.output.json' with { type: 'json' };
import a1Taller from '../test/golden/a1/taller-repuestos.output.json' with { type: 'json' };
import a1Reservas from '../test/golden/a1/reservas-salas-estudio.output.json' with { type: 'json' };
import a1Colaciones from '../test/golden/a1/pedidos-colaciones.output.json' with { type: 'json' };
import a1Voluntariado from '../test/golden/a1/voluntariado-ong.output.json' with { type: 'json' };
import a2Rotacion from '../test/golden/a2/rotacion-soporte.output.json' with { type: 'json' };
import a2Taller from '../test/golden/a2/taller-repuestos.output.json' with { type: 'json' };
import a2Reservas from '../test/golden/a2/reservas-salas-estudio.output.json' with { type: 'json' };
import a2Colaciones from '../test/golden/a2/pedidos-colaciones.output.json' with { type: 'json' };
import a2Voluntariado from '../test/golden/a2/voluntariado-ong.output.json' with { type: 'json' };
import a3Rotacion from '../test/golden/a3/rotacion-soporte.output.json' with { type: 'json' };
import a4Rotacion from '../test/golden/a4/rotacion-soporte.output.json' with { type: 'json' };
import a5Rotacion from '../test/golden/a5/rotacion-soporte.output.json' with { type: 'json' };
import a6Rotacion from '../test/golden/a6/rotacion-soporte.output.json' with { type: 'json' };
import a7Rotacion from '../test/golden/a7/rotacion-soporte.output.json' with { type: 'json' };

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'golden');

const CASES: GoldenCase[] = [
  rotacionInput as GoldenCase,
  tallerInput as GoldenCase,
  reservasInput as GoldenCase,
  colacionesInput as GoldenCase,
  voluntariadoInput as GoldenCase,
];

/**
 * A1 y A2 tienen snapshot en los cinco casos (ID-97, ID-117). De A3 en
 * adelante solo el primero: los demás se graban la primera vez que el runner
 * corre con `--update` contra la API real. Hasta entonces se reportan como
 * "sin referencia", no como regresión.
 */
const SNAPSHOTS: GoldenSnapshots = {
  A1_DISCOVERY: {
    'rotacion-soporte': a1Rotacion,
    'taller-repuestos': a1Taller,
    'reservas-salas-estudio': a1Reservas,
    'pedidos-colaciones': a1Colaciones,
    'voluntariado-ong': a1Voluntariado,
  },
  A2_DATAMODEL: {
    'rotacion-soporte': a2Rotacion,
    'taller-repuestos': a2Taller,
    'reservas-salas-estudio': a2Reservas,
    'pedidos-colaciones': a2Colaciones,
    'voluntariado-ong': a2Voluntariado,
  },
  A3_APIDESIGNER: { 'rotacion-soporte': a3Rotacion },
  A4_UXDESIGNER: { 'rotacion-soporte': a4Rotacion },
  A5_ARCHITECT: { 'rotacion-soporte': a5Rotacion },
  A7_UNITTESTS: { 'rotacion-soporte': a7Rotacion },
  A6_DOCWRITER: { 'rotacion-soporte': a6Rotacion },
};

const CARPETA_POR_AGENTE: Record<string, string> = {
  A1_DISCOVERY: 'a1',
  A2_DATAMODEL: 'a2',
  A3_APIDESIGNER: 'a3',
  A4_UXDESIGNER: 'a4',
  A5_ARCHITECT: 'a5',
  A6_DOCWRITER: 'a6',
  A7_UNITTESTS: 'a7',
};

function describir(resultado: StageResult): string {
  const lineas: string[] = [];

  if (resultado.schemaIssues.length > 0) {
    lineas.push('  no valida contra el contrato:');
    for (const issue of resultado.schemaIssues) lineas.push(`    ${issue}`);
  }
  if (resultado.postcheckIssues.length > 0) {
    lineas.push('  incumple sus propias invariantes:');
    for (const issue of resultado.postcheckIssues) lineas.push(`    ${issue}`);
  }
  if (resultado.differences === null) {
    lineas.push('  sin snapshot de referencia (corre con --update para grabarlo)');
  } else {
    lineas.push(formatDifferences(resultado.differences));
  }

  return lineas.join('\n');
}

async function grabar(resultado: StageResult): Promise<void> {
  const carpeta = CARPETA_POR_AGENTE[resultado.agentId];
  if (carpeta === undefined) return;
  const destino = join(GOLDEN_DIR, carpeta);
  await mkdir(destino, { recursive: true });
  await writeFile(
    join(destino, `${resultado.caseId}.output.json`),
    `${JSON.stringify(resultado.output, null, 2)}\n`,
    'utf8',
  );
}

async function main(): Promise<void> {
  const actualizar = process.argv.includes('--update');
  const config = loadRouterConfig();
  const ledger = new CostLedger(randomUUID(), config.tokenBudgetPerRun);

  console.log(
    `Golden set: ${CASES.length} casos × 6 etapas por lotes${actualizar ? ' (grabando snapshots)' : ''}.\n`,
  );

  const report = await runGoldenSet({
    cases: CASES,
    snapshots: SNAPSHOTS,
    // Siempre contra la API de Anthropic, aunque LLM_PROVIDER=foundry:
    // Foundry no tiene Batch API (docs/adr/0002).
    transport: new AnthropicBatchTransport(),
    config,
    ledger,
    onStage: (agentId, resultados) => {
      console.log(`\n${agentId}`);
      for (const resultado of resultados) {
        const marca = esRegresion(resultado) ? '✗' : '✓';
        console.log(`  ${marca} ${resultado.caseId}`);
        const detalle = describir(resultado);
        if (detalle.trim() !== 'sin diferencias estructurales') console.log(detalle);
      }
    },
    batch: {
      onProgress: (status) =>
        process.stdout.write(
          `\r  lote ${status.batchId}: ${status.succeeded} ok, ${status.errored} con error   `,
        ),
    },
  });

  if (actualizar) {
    for (const resultado of report.results) {
      if (resultado.schemaIssues.length === 0) await grabar(resultado);
    }
    console.log('\nSnapshots grabados.');
  }

  console.log(`\n${ledger.formatBreakdown()}`);
  console.log(`\nCosto con descuento de lote: USD ${report.totalCostUsd.toFixed(4)}`);

  if (!actualizar && report.regressions.length > 0) {
    console.error(`\n${report.regressions.length} regresión(es) contra los snapshots.`);
    process.exitCode = 1;
  }
}

await main();
