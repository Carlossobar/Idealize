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

  it('en modo demo saca los colores y las tipografías que nombran las fuentes, con su cita', () => {
    const brief = demoSourceBrief(
      renderSourcesContent({
        project: proyecto,
        sources: [
          { n: 1, kind: 'document', name: 'Guía', url: null, text: 'Colores de marca: #2F5D3A y #c2703d. Títulos en Fraunces.' },
          { n: 2, kind: 'link', name: 'Sitio', url: 'https://x.example/', text: 'Colores más usados en su CSS: #2f5d3a, #faf7f0.' },
        ],
      }),
    );
    expect(brief.visualTokens.colors).toEqual([
      { hex: '#2f5d3a', role: 'otro', sources: [1] },
      { hex: '#c2703d', role: 'otro', sources: [1] },
      { hex: '#faf7f0', role: 'otro', sources: [2] },
    ]);
    expect(brief.visualTokens.fonts).toEqual([{ family: 'Fraunces', use: 'cualquiera', sources: [1] }]);
  });

  it('quita los tokens que citan fuentes inexistentes', () => {
    const limpio = keepValidCitations(
      {
        summary: 'Resumen.',
        definition: [],
        architecture: [],
        visualStyle: [],
        visualTokens: {
          colors: [
            { hex: '#0e7490', role: 'primario', sources: [1, 9] },
            { hex: '#f59e0b', role: 'acento', sources: [9] },
          ],
          fonts: [],
          shape: { value: 'suave', sources: [9] },
          density: null,
        },
        tensions: [],
      },
      [1],
    );
    expect(limpio.visualTokens.colors).toEqual([{ hex: '#0e7490', role: 'primario', sources: [1] }]);
    expect(limpio.visualTokens.shape).toBeNull();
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
      visualTokens: {
        colors: [{ hex: '#0f766e', role: 'primario', sources: [2] }],
        fonts: [{ family: 'Inter', use: 'texto', sources: [2] }],
        shape: null,
        density: null,
      },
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

  it('A4 recibe los tokens de las fuentes de inspiración', () => {
    const contenido = a4UxDesigner.renderUserContent(a4UxDesigner.buildInput(conBrief(), feedback));
    expect(contenido).toContain('Tokens de las fuentes de inspiración (visualTokens)');
    expect(contenido).toContain('#0f766e');
  });

  it('A5 recibe la arquitectura', () => {
    const contenido = a5Architect.renderUserContent(a5Architect.buildInput(conBrief(), feedback));
    expect(contenido).toContain('- Todo corre en Azure. [3]');
  });

  it('sin brief, sus mensajes no cambian', () => {
    const contenido = a4UxDesigner.renderUserContent(a4UxDesigner.buildInput(fullState(), feedback));
    expect(contenido).not.toContain('Referencias de estilo visual');
    expect(contenido).toContain('decide el sistema visual desde el producto');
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
        visualTokens: { colors: [], fonts: [], shape: null, density: null },
        tensions: [],
      },
      question: '¿Qué colores uso?',
    });
    expect(contenido).toContain('- [1] Marca (https://marca.example/)');
    expect(contenido).toContain('Brief de fuentes');
  });
});
