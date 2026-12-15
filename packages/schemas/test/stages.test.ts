import { describe, expect, it } from 'vitest';
import { STAGE_ORDER, StageId, nextStage, precedingStages } from '../src/index.js';

describe('orden de etapas', () => {
  it('cubre exactamente las nueve etapas declaradas en StageId', () => {
    expect([...STAGE_ORDER].sort()).toEqual([...StageId.options].sort());
  });

  it('nextStage avanza según el orden y termina en null', () => {
    expect(nextStage('problem-definition')).toBe('target-users');
    expect(nextStage('api-design')).toBe('frontend-design');
    expect(nextStage('final-review')).toBeNull();
  });

  it('nextStage falla ante una etapa desconocida en vez de devolver null', () => {
    expect(() => nextStage('despliegue' as never)).toThrow(/Etapa desconocida/);
  });

  it('precedingStages devuelve todo lo que ya es vinculante', () => {
    expect(precedingStages('data-model')).toEqual([
      'problem-definition',
      'target-users',
      'mvp-scope',
    ]);
    expect(precedingStages('problem-definition')).toEqual([]);
  });
});
