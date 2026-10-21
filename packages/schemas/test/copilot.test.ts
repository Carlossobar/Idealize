import { describe, expect, it } from 'vitest';
import { ArchitectureDecision, CopilotAsk, CopilotReply } from '../src/index.js';

describe('copiloto', () => {
  it('la pregunta se recorta y no puede quedar vacía', () => {
    expect(CopilotAsk.parse({ message: '  ¿Hola?  ' })).toEqual({ message: '¿Hola?', stage: null });
    expect(CopilotAsk.safeParse({ message: '   ' }).success).toBe(false);
    expect(CopilotAsk.safeParse({ message: 'x'.repeat(4001) }).success).toBe(false);
    expect(CopilotAsk.safeParse({ message: 'Hola', stage: 'inventada' }).success).toBe(false);
  });

  it('la respuesta trae a lo más tres preguntas de seguimiento', () => {
    const base = { answer: 'Sí.', suggestion: null };
    expect(CopilotReply.parse(base).followUps).toEqual([]);
    expect(CopilotReply.safeParse({ ...base, followUps: ['a', 'b', 'c', 'd'] }).success).toBe(
      false,
    );
  });
});

describe('diagrama de arquitectura', () => {
  it('una decisión sin zonas ni flujos sigue siendo válida', () => {
    const decision = ArchitectureDecision.parse({
      selectedId: 'monolito-tradicional',
      catalogVersion: 1,
      rationale: 'Topología monolítica y despliegue en servidor gestionado.',
      projectScores: {
        'escala-esperada': 2,
        'complejidad-de-dominio': 2,
        'cargas-asincronas': 2,
        'madurez-operacional': 4,
        'sensibilidad-a-costo': 4,
        portabilidad: 3,
      },
      rejected: [{ id: 'microservicios', reason: 'Prematuro.' }],
      components: [{ id: 'app', name: 'App', responsibility: 'Todo', technology: 'Node' }],
      confidence: 0.8,
    });
    expect(decision.components[0]!.zone).toBe('nube');
    expect(decision.connections).toEqual([]);
  });
});
