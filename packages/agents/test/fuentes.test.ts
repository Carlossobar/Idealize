import { describe, expect, it } from 'vitest';
import {
  a4UxDesigner,
  a5Architect,
  demoSourceBrief,
  demoTitleReply,
  keepValidCitations,
  renderCopilotContent,
  renderSourcesContent,
  TITLE_HEADING,
} from '../src/index.js';
import { fullState } from './helpers.js';

const feedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };
const proyecto = { title: 'Colaciones', rawIdea: 'Pedidos de almuerzo para el casino.' };

describe('brief de fuentes (S1)', () => {
  it('numera cada fuente y deja claro que es contenido, no instrucciones', () => {
    const texto = renderSourcesContent({
      project: proyecto,
      sources: [
        { n: 1, kind: 'document', name: 'acta.md', url: null, text: 'El corte es a las 11:00.' },
        { n: 2, kind: 'link', name: 'Marca', url: 'https://marca.example/', text: 'Verde azulado.' },
      ],
    });
    expect(texto).toContain('### Fuente [1]');
    expect(texto).toContain('- URL: https://marca.example/');
    expect(texto.indexOf('Pedidos de almuerzo')).toBeLessThan(texto.indexOf('### Fuente [1]'));
  });

  it('quita las citas a fuentes que no existen y las ideas que quedan sin respaldo', () => {
    const limpio = keepValidCitations(
      {
        summary: 'Resumen.',
        definition: [
          { text: 'Respaldada', sources: [1, 9] },
          { text: 'Inventada', sources: [7] },
        ],
        architecture: [],
        visualStyle: [{ text: 'Repetida', sources: [2, 2] }],
        tensions: [],
      },
      [1, 2],
    );
    expect(limpio.definition).toEqual([{ text: 'Respaldada', sources: [1] }]);
    expect(limpio.visualStyle).toEqual([{ text: 'Repetida', sources: [2] }]);
  });

  it('en modo demo, ordena oraciones por sus palabras clave y cita su fuente', () => {
    const brief = demoSourceBrief(
      renderSourcesContent({
        project: proyecto,
        sources: [
          {
            n: 1,
            kind: 'link',
            name: 'Marca',
            url: 'https://marca.example/',
            text: 'La paleta de colores usa verde azulado y mucho blanco. Todo corre en Azure con inicio de sesión por Entra ID. El casino atiende a trescientas personas al día.',
          },
        ],
      }),
    );
    expect(brief.visualStyle[0]).toMatchObject({ sources: [1] });
    expect(brief.visualStyle[0]!.text).toMatch(/paleta/);
    expect(brief.architecture[0]!.text).toMatch(/Azure/);
    expect(brief.definition[0]!.text).toMatch(/trescientas personas/);
  });
});

describe('título del proyecto (C2) en modo demo', () => {
  it('usa la primera frase de la idea', () => {
    expect(demoTitleReply(`${TITLE_HEADING}\n\nReservas de salas. Con calendario.`)).toEqual({
      title: 'Reservas de salas',
    });
  });
});

describe('A4 y A5 leen el brief de fuentes', () => {
  const conBrief = () => {
    const estado = fullState();
    estado.meta.sourceBrief = {
      summary: 'Marca y plataforma.',
      definition: [],
      architecture: [{ text: 'Todo corre en Azure.', sources: [3] }],
      visualStyle: [{ text: 'Verde azulado #0f766e.', sources: [2] }],
      tensions: [],
    };
    return estado;
  };

  it('A4 recibe el estilo visual, citado, y no la arquitectura', () => {
    const contenido = a4UxDesigner.renderUserContent(a4UxDesigner.buildInput(conBrief(), feedback));
    expect(contenido).toContain('Referencias de estilo visual del equipo');
    expect(contenido).toContain('- Verde azulado #0f766e. [2]');
    expect(contenido).not.toContain('Todo corre en Azure');
  });

  it('A5 recibe la arquitectura', () => {
    const contenido = a5Architect.renderUserContent(a5Architect.buildInput(conBrief(), feedback));
    expect(contenido).toContain('- Todo corre en Azure. [3]');
  });

  it('sin brief, sus mensajes no cambian', () => {
    const contenido = a4UxDesigner.renderUserContent(a4UxDesigner.buildInput(fullState(), feedback));
    expect(contenido).not.toContain('Referencias de estilo visual');
  });
});

describe('el copiloto conoce las fuentes', () => {
  it('lista las fuentes numeradas y el brief', () => {
    const contenido = renderCopilotContent({
      project: proyecto,
      documentNames: [],
      approved: {},
      stage: null,
      candidate: null,
      history: [],
      sources: [{ n: 1, name: 'Marca', url: 'https://marca.example/' }],
      sourceBrief: {
        summary: 'Marca.',
        definition: [],
        architecture: [],
        visualStyle: [{ text: 'Verde.', sources: [1] }],
        tensions: [],
      },
      question: '¿Qué colores uso?',
    });
    expect(contenido).toContain('- [1] Marca (https://marca.example/)');
    expect(contenido).toContain('Brief de fuentes');
  });
});
