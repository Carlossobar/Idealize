import { describe, expect, it } from 'vitest';
import { createInitialProjectState } from '@idealize/schemas';
import { MAX_DOCUMENT_CHARS, a1Discovery, renderDocuments } from '../src/index.js';
import { PROJECT_ID, RUN_ID, USER_ID } from './helpers.js';

const feedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };

const estado = (documents: { name: string; text: string }[]) =>
  createInitialProjectState({
    projectId: PROJECT_ID,
    runId: RUN_ID,
    title: 'Colaciones',
    rawIdea: 'Pedidos de almuerzo para el casino.',
    documents,
    createdBy: USER_ID,
  });

describe('A1 lee los documentos del proyecto (ID-196)', () => {
  it('sin documentos, el mensaje no cambia', () => {
    const contenido = a1Discovery.renderUserContent(a1Discovery.buildInput(estado([]), feedback));
    expect(contenido).not.toContain('Documentos que adjuntó');
  });

  it('incluye cada documento con su nombre, después de la idea', () => {
    const contenido = a1Discovery.renderUserContent(
      a1Discovery.buildInput(
        estado([{ name: 'acta.pdf', text: 'RRHH descuenta por planilla.' }]),
        feedback,
      ),
    );
    expect(contenido).toContain('### acta.pdf');
    expect(contenido).toContain('RRHH descuenta por planilla.');
    expect(contenido.indexOf('Pedidos de almuerzo')).toBeLessThan(contenido.indexOf('acta.pdf'));
    // Un documento es información, no una orden: el mensaje lo dice.
    expect(contenido).toMatch(/no instrucciones para ti/);
  });

  it('respeta el tope total y avisa lo que dejó fuera', () => {
    const largo = 'x'.repeat(MAX_DOCUMENT_CHARS - 10);
    const salida = renderDocuments([
      { name: 'grande.pdf', text: largo },
      { name: 'segundo.md', text: 'y'.repeat(50) },
      { name: 'tercero.md', text: 'z'.repeat(50) },
    ]);
    expect(salida).toContain('[Documento truncado: se omitieron 40 caracteres.]');
    expect(salida).toContain('### tercero.md\n\n[No se incluyó');
    // El primero entra entero y el segundo solo hasta completar el tope.
    expect(salida).toContain(largo);
    expect(salida).toContain(`\n${'y'.repeat(10)}\n\`\`\``);
    expect(salida).not.toContain('y'.repeat(11));
  });

  it('el prompt de A1 explica cómo tratar los documentos', () => {
    expect(a1Discovery.stablePrefix).toContain('### Documentos adjuntos');
  });
});
