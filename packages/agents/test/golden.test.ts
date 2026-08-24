import { describe, expect, it } from 'vitest';
import { a1Discovery, a2DataModel, a3ApiDesigner, a4UxDesigner } from '../src/index.js';
import { GOLDEN, fullState, stateWith } from './helpers.js';

/**
 * DoD de ID-13: el agente produce JSON válido contra su schema en los dos
 * casos del golden set. Para ID-14 a ID-16 (versión v0) es un caso cada uno.
 *
 * Este archivo corre sin llave de API: valida la salida de referencia del
 * golden contra el contrato y contra los postchecks. Que el modelo real
 * cumpla lo mismo se comprueba en `golden-live.test.ts`, que solo corre bajo
 * IDEALIZE_GOLDEN_LIVE=1 para no gastar presupuesto en cada push.
 */

describe('A1 Discovery — golden set', () => {
  it('tiene exactamente los dos casos que exige el DoD', () => {
    expect(GOLDEN.a1).toHaveLength(2);
    expect(GOLDEN.a1.map((c) => c.input.id)).toEqual(['rotacion-soporte', 'taller-repuestos']);
  });

  for (const caso of GOLDEN.a1) {
    describe(caso.input.id, () => {
      it('la salida valida contra el schema del contrato', () => {
        const result = a1Discovery.contract.output.safeParse(caso.output);
        if (!result.success) {
          throw new Error(
            `El caso ${caso.input.id} no valida:\n${JSON.stringify(result.error.issues, null, 2)}`,
          );
        }
        expect(result.success).toBe(true);
      });

      it('pasa los postchecks de referencias cruzadas', () => {
        const state = stateWith({}, { title: caso.input.title, rawIdea: caso.input.rawIdea });
        const input = a1Discovery.buildInput(state, {
          attempt: 1,
          findings: [],
          answeredQuestions: [],
          rejectionNotes: [],
        });
        expect(
          a1Discovery.postcheck(a1Discovery.contract.output.parse(caso.output), input),
        ).toEqual([]);
      });

      it('declara supuestos explícitos en vez de decidir por el usuario', () => {
        const output = a1Discovery.contract.output.parse(caso.output);
        expect(output.mvpScope.assumptions.length).toBeGreaterThan(0);
        // Un supuesto útil se puede contradecir; uno que es un título, no.
        for (const assumption of output.mvpScope.assumptions) {
          expect(assumption.toLowerCase()).toContain('se asume');
        }
      });

      it('separa lo incluido de lo diferido', () => {
        const output = a1Discovery.contract.output.parse(caso.output);
        expect(output.mvpScope.includedCapabilities.length).toBeGreaterThan(0);
        expect(output.mvpScope.deferredCapabilities.length).toBeGreaterThan(0);
      });
    });
  }

  it('el caso ambiguo declara más supuestos y menos confianza que el claro', () => {
    const claro = a1Discovery.contract.output.parse(GOLDEN.a1[0]!.output);
    const ambiguo = a1Discovery.contract.output.parse(GOLDEN.a1[1]!.output);

    expect(ambiguo.mvpScope.assumptions.length).toBeGreaterThan(claro.mvpScope.assumptions.length);
    expect(ambiguo.confidence).toBeLessThan(claro.confidence);
  });
});

describe('A2 DataModel — golden set', () => {
  const input = () =>
    a2DataModel.buildInput(stateWith({ discovery: GOLDEN.a1[0].output }), {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });

  it('valida contra el schema del contrato', () => {
    const result = a2DataModel.contract.output.safeParse(GOLDEN.a2);
    if (!result.success) {
      throw new Error(`No valida:\n${JSON.stringify(result.error.issues, null, 2)}`);
    }
    expect(result.success).toBe(true);
  });

  it('pasa los postchecks', () => {
    const output = a2DataModel.contract.output.parse(GOLDEN.a2);
    expect(a2DataModel.postcheck(output, input())).toEqual([]);
  });

  it('modela la trazabilidad que pide el enunciado', () => {
    const output = a2DataModel.contract.output.parse(GOLDEN.a2);
    const rotacion = output.entities.find((e) => e.id === 'rotacion')!;
    const nombres = rotacion.attributes.map((a) => a.name);
    expect(nombres).toContain('creada_por');
    expect(nombres).toContain('creada_en');
  });
});

describe('A3 ApiDesigner — golden set', () => {
  const input = () =>
    a3ApiDesigner.buildInput(stateWith({ discovery: GOLDEN.a1[0].output, dataModel: GOLDEN.a2 }), {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });

  it('valida contra el schema del contrato', () => {
    const result = a3ApiDesigner.contract.output.safeParse(GOLDEN.a3);
    if (!result.success) {
      throw new Error(`No valida:\n${JSON.stringify(result.error.issues, null, 2)}`);
    }
    expect(result.success).toBe(true);
  });

  it('pasa los postchecks', () => {
    const output = a3ApiDesigner.contract.output.parse(GOLDEN.a3);
    expect(a3ApiDesigner.postcheck(output, input())).toEqual([]);
  });

  it('todo endpoint con roles declara su regla de autorización de backend', () => {
    const output = a3ApiDesigner.contract.output.parse(GOLDEN.a3);
    for (const endpoint of output.endpoints) {
      if (endpoint.allowedRoles.length > 0) {
        expect(endpoint.authorizationRule, `endpoint ${endpoint.id}`).not.toBeNull();
      }
    }
  });
});

describe('A4 UxDesigner — golden set', () => {
  const input = () =>
    a4UxDesigner.buildInput(fullState(), {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });

  it('valida contra el schema del contrato', () => {
    const result = a4UxDesigner.contract.output.safeParse(GOLDEN.a4);
    if (!result.success) {
      throw new Error(`No valida:\n${JSON.stringify(result.error.issues, null, 2)}`);
    }
    expect(result.success).toBe(true);
  });

  it('pasa los postchecks', () => {
    const output = a4UxDesigner.contract.output.parse(GOLDEN.a4);
    expect(a4UxDesigner.postcheck(output, input())).toEqual([]);
  });
});
