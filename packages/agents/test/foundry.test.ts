import { describe, expect, it } from 'vitest';
import { loadRouterConfig } from '@idealize/llm';
import { a1Discovery, foundryAgentSpecs, v1Consistency } from '../src/index.js';

const specs = foundryAgentSpecs(loadRouterConfig({}), (model) => model);
const porId = new Map(specs.map((spec) => [spec.agentId, spec]));

describe('foundryAgentSpecs', () => {
  it('publica A1 a A7, V1 y V2, y deja fuera a los agentes de prueba', () => {
    expect(specs.map((spec) => spec.name)).toEqual([
      'idealize-a1-discovery',
      'idealize-a2-datamodel',
      'idealize-a3-apidesigner',
      'idealize-a4-uxdesigner',
      'idealize-a5-architect',
      'idealize-a6-docwriter',
      'idealize-a7-unittests',
      'idealize-v1-consistency',
      'idealize-v2-blocking',
    ]);
  });

  it('usa los despliegues de Claude 5.5 que existen en el proyecto', () => {
    expect(porId.get('A1_DISCOVERY')!.definition.model).toBe('claude-sonnet-5-5');
    expect(porId.get('A5_ARCHITECT')!.definition.model).toBe('claude-opus-5-5');
    expect(porId.get('A6_DOCWRITER')!.definition.model).toBe('claude-opus-5-5');
  });

  it('las instrucciones son el prefijo estable, igual al que usan los otros transportes', () => {
    expect(porId.get('A1_DISCOVERY')!.definition.instructions).toBe(a1Discovery.stablePrefix);
    expect(porId.get('V1_CONSISTENCY')!.definition.instructions).toBe(v1Consistency.stablePrefix);
  });

  it('respeta el modelo y el despliegue configurados', () => {
    const [v1] = foundryAgentSpecs(
      loadRouterConfig({ IDEALIZE_MODEL_V1_CONSISTENCY: 'claude-sonnet-5-5' }),
      (model) => `${model}-dev`,
    ).filter((spec) => spec.agentId === 'V1_CONSISTENCY');
    expect(v1!.definition.model).toBe('claude-sonnet-5-5-dev');
  });

  it('cada agente lleva el JSON Schema de salida de su contrato', () => {
    for (const spec of specs) {
      expect(spec.definition.text.format).toMatchObject({
        type: 'json_schema',
        name: spec.agentId,
        strict: true,
        schema: { type: 'object' },
      });
    }
  });
});
