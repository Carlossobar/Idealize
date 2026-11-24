import { describe, expect, it } from 'vitest';
import {
  a1Discovery,
  a2DataModel,
  a3ApiDesigner,
  a4UxDesigner,
  a5Architect,
  a6DocWriter,
  a7UnitTests,
  projectGraph,
  runDeterministicRules,
} from '../src/index.js';
import { dataModelToMermaid } from '@idealize/schemas';
import { GOLDEN, fullState, stateWith } from './helpers.js';

/**
 * DoD de ID-13 a ID-18: los agentes producen JSON válido contra su schema en los
 * casos del golden set.
 *
 * Este archivo corre sin llave de API: valida la salida de referencia del
 * golden contra el contrato y contra los postchecks. Que el modelo real
 * cumpla lo mismo se comprueba en `golden-live.test.ts`, que solo corre bajo
 * IDEALIZE_GOLDEN_LIVE=1 para no gastar presupuesto en cada push.
 */

describe('A1 Discovery — golden set', () => {
  it('tiene el caso claro y el ambiguo primero, y al menos tres casos (ID-97)', () => {
    expect(GOLDEN.a1.length).toBeGreaterThanOrEqual(3);
    expect(GOLDEN.a1.slice(0, 2).map((c) => c.input.id)).toEqual([
      'rotacion-soporte',
      'taller-repuestos',
    ]);
    const ids = GOLDEN.a1.map((c) => c.input.id);
    expect(new Set(ids).size).toBe(ids.length);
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

describe('A2 DataModel — golden set completo (ID-117)', () => {
  it('tiene al menos cinco casos, cada uno derivado de un caso de A1', () => {
    expect(GOLDEN.a2Casos.length).toBeGreaterThanOrEqual(5);
    const deA1 = new Set(GOLDEN.a1.map((c) => c.input.id));
    for (const caso of GOLDEN.a2Casos) expect(deA1.has(caso.id)).toBe(true);
  });

  for (const caso of GOLDEN.a2Casos) {
    describe(caso.id, () => {
      const output = () => a2DataModel.contract.output.parse(caso.dataModel);

      it('valida contra el schema y pasa las reglas del modelo', () => {
        const input = a2DataModel.buildInput(stateWith({ discovery: caso.discovery }), {
          attempt: 1,
          findings: [],
          answeredQuestions: [],
          rejectionNotes: [],
        });
        expect(a2DataModel.postcheck(output(), input)).toEqual([]);
      });

      it('no tiene errores de V1 contra su propio Discovery', () => {
        const graph = projectGraph(
          'data-model',
          stateWith({ discovery: caso.discovery }),
          caso.dataModel,
        );
        const errores = runDeterministicRules(graph).filter((f) => f.severity === 'error');
        expect(errores.map((f) => `${f.code}: ${f.message}`)).toEqual([]);
      });

      it('se puede dibujar como erDiagram de Mermaid (ID-120)', () => {
        const diagrama = dataModelToMermaid(output());
        expect(diagrama.startsWith('erDiagram')).toBe(true);
        for (const entity of output().entities) expect(diagrama).toContain(`${entity.tableName} {`);
      });
    });
  }

  it('entre todos ejercitan los tipos y cardinalidades difíciles', () => {
    const modelos = GOLDEN.a2Casos.map((c) => a2DataModel.contract.output.parse(c.dataModel));
    const tipos = new Set(
      modelos.flatMap((m) => m.entities.flatMap((e) => e.attributes.map((a) => a.type))),
    );
    const cardinalidades = new Set(
      modelos.flatMap((m) => m.relationships.map((r) => r.cardinality)),
    );
    for (const tipo of ['decimal', 'enum', 'date', 'timestamptz', 'integer', 'boolean']) {
      expect(tipos.has(tipo as never), tipo).toBe(true);
    }
    expect(cardinalidades.has('N:M')).toBe(true);
    expect(modelos.some((m) => m.indexes.some((i) => i.unique && i.attributeIds.length > 1))).toBe(
      true,
    );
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

describe('A5 Architect — golden set', () => {
  const input = () =>
    a5Architect.buildInput(fullState(), {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });

  it('valida contra el schema del contrato', () => {
    const result = a5Architect.contract.output.safeParse(GOLDEN.a5);
    if (!result.success) {
      throw new Error(`No valida:\n${JSON.stringify(result.error.issues, null, 2)}`);
    }
    expect(result.success).toBe(true);
  });

  it('pasa los postchecks', () => {
    const output = a5Architect.contract.output.parse(GOLDEN.a5);
    expect(a5Architect.postcheck(output, input())).toEqual([]);
  });

  it('explica el match en ambos ejes (topología y despliegue)', () => {
    const output = a5Architect.contract.output.parse(GOLDEN.a5);
    const lower = output.rationale.toLowerCase();
    expect(lower).toMatch(/topolog|desacoplad|monolit|distribuid/);
    expect(lower).toMatch(/despliegue|servidor|proveedor|contenedor|docker/);
  });

  it('justifica el descarte de alternativas con motivos no vacíos', () => {
    const output = a5Architect.contract.output.parse(GOLDEN.a5);
    expect(output.rejected.length).toBeGreaterThan(0);
    for (const r of output.rejected) {
      expect(r.reason.length).toBeGreaterThan(10);
      expect(r.id).not.toBe(output.selectedId);
    }
  });
});

describe('A6 DocWriter — golden set', () => {
  const input = () =>
    a6DocWriter.buildInput(fullState(), {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });
  const documentos = () =>
    a6DocWriter.assemble!(a6DocWriter.contract.output.parse(GOLDEN.a6), input());

  it('la narrativa valida contra el schema del contrato', () => {
    const result = a6DocWriter.contract.output.safeParse(GOLDEN.a6);
    if (!result.success) {
      throw new Error(`No valida:\n${JSON.stringify(result.error.issues, null, 2)}`);
    }
    expect(result.success).toBe(true);
  });

  it('los documentos armados validan contra el schema de la etapa y pasan los postchecks', () => {
    const output = documentos();
    expect(a6DocWriter.stageOutput!.safeParse(output).success).toBe(true);
    expect(a6DocWriter.postcheck(output, input())).toEqual([]);
  });

  it('genera exactamente los tres documentos finales autocontenidos', () => {
    const output = documentos();
    expect(output.documents).toHaveLength(3);
    const kinds = output.documents.map((d) => d.kind).sort();
    expect(kinds).toEqual(['arquitectura', 'diseno', 'especificacion-producto']);
  });

  it('especificacion-producto.md incluye un párrafo/sección de estrategia de testing', () => {
    const docSpec = documentos().documents.find((d) => d.kind === 'especificacion-producto')!;
    const lower = docSpec.markdown.toLowerCase();
    expect(lower).toContain('testing');
    expect(lower).toContain('unitarias');
  });

  it('ambos documentos no contienen referencias colgantes', () => {
    for (const doc of documentos().documents) {
      expect(doc.danglingReferences).toEqual([]);
      expect(doc.markdown.length).toBeGreaterThanOrEqual(500);
    }
  });

  it('vuelca cada id aprobado tal cual, sin pasar por el modelo', () => {
    const state = fullState();
    const docSpec = documentos().documents.find((d) => d.kind === 'especificacion-producto')!;
    const aprobados = [
      ...state.discovery!.value.requirements.map((r) => r.id),
      ...state.discovery!.value.businessRules.map((r) => r.id),
      ...state.discovery!.value.edgeCases.map((c) => c.id),
      ...state.dataModel!.value.entities.flatMap((e) => e.attributes.map((a) => a.name)),
      ...state.apiSpec!.value.endpoints.map((e) => e.id),
      ...state.uxSpec!.value.screens.map((p) => p.route),
    ];
    for (const valor of aprobados) expect(docSpec.markdown).toContain(valor);
  });

  it('a la narrativa le llega un resumen, no el estado completo', () => {
    const state = fullState();
    // Lo que recibía cuando transcribía los documentos: cada sección completa.
    // En este caso el resumen mide el 60 % de eso.
    const completo = [
      state.discovery!.value,
      state.dataModel!.value,
      state.apiSpec!.value,
      state.uxSpec!.value,
      state.architecture!.value,
    ].map((seccion) => JSON.stringify(seccion, null, 2));
    expect(a6DocWriter.renderUserContent(input()).length).toBeLessThan(
      completo.join('').length * 0.65,
    );
  });

  it('vuelca los casos unitarios aprobados en la etapa 8 con todos sus campos', () => {
    const doc = documentos().documents.find((d) => d.kind === 'especificacion-producto')!;
    for (const caso of GOLDEN.a7.cases) {
      expect(doc.markdown).toContain(`#### ${caso.title} (\`${caso.id}\`)`);
      expect(doc.markdown).toContain(caso.target);
      expect(doc.markdown).toContain(caso.expectedResult);
    }
  });

  it('A6 ya no redacta casos unitarios: un `unit` en la narrativa se descarta', () => {
    const parsed = a6DocWriter.contract.output.parse({
      ...GOLDEN.a6,
      testingStrategy: { ...GOLDEN.a6.testingStrategy, unit: [{ id: 'ut-x' }] },
    });
    expect(parsed.testingStrategy).not.toHaveProperty('unit');
  });
});

describe('A7 UnitTests — golden set', () => {
  const input = () =>
    a7UnitTests.buildInput(fullState(), {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });

  it('valida contra el schema del contrato', () => {
    const result = a7UnitTests.contract.output.safeParse(GOLDEN.a7);
    if (!result.success) {
      throw new Error(`No valida:\n${JSON.stringify(result.error.issues, null, 2)}`);
    }
    expect(result.success).toBe(true);
  });

  it('pasa los postchecks', () => {
    const output = a7UnitTests.contract.output.parse(GOLDEN.a7);
    expect(a7UnitTests.postcheck(output, input())).toEqual([]);
  });

  it('cubre todas las reglas de negocio del caso', () => {
    const output = a7UnitTests.contract.output.parse(GOLDEN.a7);
    const cubiertas = new Set(output.cases.flatMap((caso) => caso.businessRuleIds));
    for (const regla of GOLDEN.a1[0].output.businessRules) expect(cubiertas).toContain(regla.id);
  });

  it('no corre sin la arquitectura aprobada', () => {
    const sinArquitectura = { ...fullState(), architecture: null };
    expect(() =>
      a7UnitTests.buildInput(sinArquitectura, {
        attempt: 1,
        findings: [],
        answeredQuestions: [],
        rejectionNotes: [],
      }),
    ).toThrow(/architecture/);
  });
});

describe('A6 — design.md', () => {
  const input = () =>
    a6DocWriter.buildInput(fullState(), {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });
  const diseno = () =>
    a6DocWriter
      .assemble!(a6DocWriter.contract.output.parse(GOLDEN.a6), input())
      .documents.find((d) => d.kind === 'diseno')!;
  const ux = GOLDEN.a4;

  it('se entrega como design.md y cubre la etapa de frontend', () => {
    expect(diseno().fileName).toBe('design.md');
    expect(diseno().coversStages).toEqual(['frontend-design']);
  });

  it('entrega cada color de la paleta como token CSS con su valor', () => {
    const md = diseno().markdown;
    expect(md).toContain('```css');
    expect(md).toContain(`--color-primary: ${ux.visualSystem.palette.primary.hex};`);
    for (const color of Object.values(ux.visualSystem.palette)) expect(md).toContain(color.hex);
  });

  it('entrega las tipografías, el radio y el espaciado que pintó el prototipo', () => {
    const md = diseno().markdown;
    expect(md).toContain(ux.visualSystem.headingFont);
    expect(md).toContain(ux.visualSystem.bodyFont);
    expect(md).toMatch(/--radius: \d+px;/);
    expect(md).toMatch(/--space-gap: \d+px;/);
  });

  it('el bloque JSON de tokens es JSON válido', () => {
    const md = diseno().markdown;
    const json = md.split('```json\n')[1]!.split('\n```')[0]!;
    expect(JSON.parse(json).color.primary).toBe(ux.visualSystem.palette.primary.hex);
  });

  it('incluye cada pantalla con su ruta, su contenido de ejemplo y la navegación', () => {
    const md = diseno().markdown;
    for (const pantalla of ux.screens) {
      expect(md).toContain(pantalla.route);
      for (const bloque of pantalla.blocks) expect(md).toContain(bloque.id);
    }
    expect(md).toContain('```mermaid');
    expect(md).toContain('## 7. Navegación');
  });

  it('mide el contraste de la paleta', () => {
    expect(diseno().markdown).toContain('Texto sobre fondo');
  });

  it('una propuesta anterior al sistema visual igual se entrega, avisando que no hay tokens', () => {
    const state = fullState();
    state.uxSpec!.value.visualSystem = null;
    const entrada = a6DocWriter.buildInput(state, {
      attempt: 1,
      findings: [],
      answeredQuestions: [],
      rejectionNotes: [],
    });
    const output = a6DocWriter.assemble!(a6DocWriter.contract.output.parse(GOLDEN.a6), entrada);
    const doc = output.documents.find((d) => d.kind === 'diseno')!;
    expect(doc.markdown).toContain('anterior al sistema visual');
    expect(a6DocWriter.postcheck(output, entrada)).toEqual([]);
  });
});
