import { describe, expect, it } from 'vitest';
import { SHARED_PREFIX, renderFeedback } from '../src/index.js';
import {
  a1Discovery,
  a2DataModel,
  a3ApiDesigner,
  a4UxDesigner,
  a5Architect,
  a6DocWriter,
} from '../src/index.js';

const especialistas = [
  ['A1', a1Discovery],
  ['A2', a2DataModel],
  ['A3', a3ApiDesigner],
  ['A4', a4UxDesigner],
  ['A5', a5Architect],
  ['A6', a6DocWriter],
] as const;

describe('prefijo estable y prompt caching', () => {
  it.each(especialistas)('%s incluye el prefijo compartido', (_nombre, especialista) => {
    expect(especialista.stablePrefix.startsWith(SHARED_PREFIX)).toBe(true);
  });

  it.each(especialistas)('%s no contiene nada volátil', (_nombre, especialista) => {
    // Una fecha o un uuid en el prefijo invalidan la caché en cada corrida y el
    // fallo es silencioso: la llamada funciona, solo que cuesta diez veces más.
    expect(especialista.stablePrefix).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(especialista.stablePrefix).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
  });

  it.each(especialistas)('%s es lo bastante largo para que la caché se active', (_n, esp) => {
    // El prefijo mínimo cacheable ronda los 1024 tokens; por debajo, la caché
    // no se activa y no hay error que lo avise.
    expect(esp.stablePrefix.length).toBeGreaterThan(3000);
  });

  it('cada especialista tiene un prefijo distinto', () => {
    const prefijos = especialistas.map(([, esp]) => esp.stablePrefix);
    expect(new Set(prefijos).size).toBe(prefijos.length);
  });

  it('el prefijo compartido lleva las reglas que sostienen el criterio del curso', () => {
    expect(SHARED_PREFIX).toMatch(/No inventes decisiones críticas/);
    expect(SHARED_PREFIX).toMatch(/otra IA, sin ningún contexto previo/);
    expect(SHARED_PREFIX).toMatch(/Respeta lo que ya fue aprobado/);
  });
});

describe('renderFeedback', () => {
  const vacio = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };

  it('no agrega nada en el primer intento sin correcciones', () => {
    expect(renderFeedback(vacio)).toBe('');
  });

  it('incluye los hallazgos del validador', () => {
    const texto = renderFeedback({
      ...vacio,
      attempt: 2,
      findings: [
        {
          code: 'ENDPOINT_SIN_ENTIDAD',
          message: 'Toca una entidad inexistente',
          suggestedFix: 'Cita solo entidades de A2',
        },
      ],
    });
    expect(texto).toContain('ENDPOINT_SIN_ENTIDAD');
    expect(texto).toContain('Cita solo entidades de A2');
  });

  it('incluye los comentarios del humano que rechazó la etapa', () => {
    const texto = renderFeedback({
      ...vacio,
      attempt: 2,
      rejectionNotes: ['Falta la métrica de éxito'],
    });
    expect(texto).toContain('Falta la métrica de éxito');
  });

  it('presenta las respuestas del usuario como decisiones ya tomadas', () => {
    const texto = renderFeedback({
      ...vacio,
      attempt: 2,
      answeredQuestions: [{ question: '¿Una o varias organizaciones?', answer: 'Una sola' }],
    });
    expect(texto).toContain('Una sola');
    expect(texto).toMatch(/decisiones tomadas/);
  });

  it('ignora las preguntas que siguen sin responder', () => {
    const texto = renderFeedback({
      ...vacio,
      attempt: 2,
      rejectionNotes: ['algo'],
      answeredQuestions: [{ question: '¿Y esto?', answer: null }],
    });
    expect(texto).not.toContain('¿Y esto?');
  });
});
