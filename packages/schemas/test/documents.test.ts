import { describe, expect, it } from 'vitest';
import { DocumentNarrative, UnitTestCase, UnitTestPlan } from '../src/index.js';

const caso = {
  id: 'ut-001',
  title: 'No permite publicar una rotación con huecos',
  description: 'La publicación de una rotación falla si existe un turno sin agente asignado.',
  requirementIds: ['bloquear-publicacion-inconsistente'],
  businessRuleIds: ['publicacion-sin-huecos'],
  target: 'publicarRotacion',
  preconditions: ['La rotación existe y está en borrador.'],
  inputs: ['rotacionId = r-1', 'turnos = [{agente: null}]'],
  expectedResult: 'El sistema rechaza la publicación con un error de validación.',
  boundaryCases: ['Turno vacío', 'Turno con agente asignado'],
  dependencies: [],
  mocks: [],
  suggestedFramework: 'Vitest',
  refs: ['publicacion-sin-huecos'],
};

const narrativa = (unit: unknown[]) => ({
  overview: 'Producto de prueba para validar el formato de los casos unitarios.',
  implementationPlan: [
    { title: 'Esquema de base de datos', description: 'Crear las tablas.', refs: [] },
  ],
  testingStrategy: {
    unit,
    integration: [{ description: 'Prueba de integración.', refs: [] }],
    e2e: [{ description: 'Recorrido e2e.', refs: [] }],
    edgeCases: [{ description: 'Caso borde.', refs: [] }],
  },
  architectureNotes: 'Notas de arquitectura mínimas para la prueba.',
});

describe('UnitTestCase', () => {
  it('acepta trazabilidad solo a requisito (no exige regla)', () => {
    const resultado = UnitTestCase.safeParse({
      ...caso,
      businessRuleIds: [],
    });
    expect(resultado.success).toBe(true);
  });

  it('acepta trazabilidad solo a regla de negocio (no exige requisito)', () => {
    const resultado = UnitTestCase.safeParse({
      ...caso,
      requirementIds: [],
    });
    expect(resultado.success).toBe(true);
  });

  it('rechaza un caso sin requisitos ni reglas de negocio', () => {
    const resultado = UnitTestCase.safeParse({
      ...caso,
      requirementIds: [],
      businessRuleIds: [],
    });
    expect(resultado.success).toBe(false);
    expect(JSON.stringify(resultado.error)).toContain('al menos un requisito');
  });

  it.each(['target', 'expectedResult'] as const)('exige %s', (campo) => {
    const incompleto = { ...caso };
    delete incompleto[campo];
    expect(UnitTestCase.safeParse(incompleto).success).toBe(false);
  });

  it.each(['preconditions', 'inputs', 'boundaryCases'] as const)('exige %s no vacío', (campo) => {
    expect(UnitTestCase.safeParse({ ...caso, [campo]: [] }).success).toBe(false);
  });

  it('acepta dependencias y mocks vacíos (solo cuando corresponda)', () => {
    expect(UnitTestCase.safeParse(caso).success).toBe(true);
  });
});

describe('UnitTestPlan — la etapa 8', () => {
  it('acepta un plan con casos estructurados', () => {
    expect(UnitTestPlan.safeParse({ cases: [caso] }).success).toBe(true);
  });

  it('no acepta el formato simple: no puede omitir los campos obligatorios', () => {
    const simple = { description: 'Un caso simple sin campos.', refs: ['publicacion-sin-huecos'] };
    expect(UnitTestPlan.safeParse({ cases: [simple] }).success).toBe(false);
  });

  it('exige al menos un caso', () => {
    expect(UnitTestPlan.safeParse({ cases: [] }).success).toBe(false);
  });

  it('rechaza dos casos con el mismo id', () => {
    const resultado = UnitTestPlan.safeParse({ cases: [caso, { ...caso, title: 'Otro' }] });
    expect(resultado.success).toBe(false);
    expect(JSON.stringify(resultado.error)).toContain('id único');
  });
});

describe('DocumentNarrative — sin casos unitarios', () => {
  it('A6 ya no redacta `unit`: si llega, se descarta', () => {
    const resultado = DocumentNarrative.parse(narrativa([caso]));
    expect(resultado.testingStrategy).not.toHaveProperty('unit');
  });
});
