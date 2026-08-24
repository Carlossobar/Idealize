import { describe, expect, it } from 'vitest';
import { AnthropicTransport, CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import { LlmStageExecution, a1Discovery, a2DataModel } from '../src/index.js';
import { GOLDEN, RUN_ID, stateWith } from './helpers.js';

/**
 * Golden set contra la API real.
 *
 * El resto de la suite valida el contrato y los postchecks con salidas de
 * referencia; esto comprueba que el **modelo** las cumple, que es lo que el DoD
 * de ID-13 pide de verdad. Gasta presupuesto, así que no corre en CI: se activa
 * con IDEALIZE_GOLDEN_LIVE=1 y necesita credencial de Anthropic.
 *
 *   IDEALIZE_GOLDEN_LIVE=1 pnpm --filter @idealize/agents test
 *
 * No compara la salida con el golden carácter a carácter: dos corridas del
 * mismo modelo no coinciden literalmente. Comprueba lo que sí debe cumplirse
 * siempre: valida contra el schema y pasa los postchecks.
 */
const ACTIVO = process.env['IDEALIZE_GOLDEN_LIVE'] === '1';

function build() {
  const ledger = new CostLedger(RUN_ID, 200_000);
  const router = new LlmRouter(new AnthropicTransport(), loadRouterConfig({}), ledger);
  return { ledger, execution: new LlmStageExecution(router) };
}

const feedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };

describe.skipIf(!ACTIVO)('golden set en vivo', () => {
  for (const caso of GOLDEN.a1) {
    it(`A1 produce JSON válido para "${caso.input.id}"`, { timeout: 300_000 }, async () => {
      const { ledger, execution } = build();
      const state = stateWith({}, { title: caso.input.title, rawIdea: caso.input.rawIdea });

      const { value } = await execution.runSpecialist({
        stage: 'problem-definition',
        state,
        feedback,
      });

      const parsed = a1Discovery.contract.output.safeParse(value);
      expect(parsed.success, JSON.stringify(parsed.error?.issues, null, 2)).toBe(true);

      const input = a1Discovery.buildInput(state, feedback);
      expect(a1Discovery.postcheck(parsed.data!, input)).toEqual([]);

      // Todo caso debe dejar constancia de lo que tuvo que asumir.
      expect(parsed.data!.mvpScope.assumptions.length).toBeGreaterThan(0);

      console.log(`\n${caso.input.id}:\n${ledger.formatBreakdown()}`);
    });
  }

  it(
    'A2 produce un modelo de datos coherente con el Discovery aprobado',
    { timeout: 300_000 },
    async () => {
      const { ledger, execution } = build();
      const state = stateWith({ discovery: GOLDEN.a1[0].output });

      const { value } = await execution.runSpecialist({ stage: 'data-model', state, feedback });

      const parsed = a2DataModel.contract.output.safeParse(value);
      expect(parsed.success, JSON.stringify(parsed.error?.issues, null, 2)).toBe(true);
      expect(a2DataModel.postcheck(parsed.data!, a2DataModel.buildInput(state, feedback))).toEqual(
        [],
      );

      console.log(`\nA2:\n${ledger.formatBreakdown()}`);
    },
  );
});
