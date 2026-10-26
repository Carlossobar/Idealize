import { V2Input, V2_BlockingGate, type OpenQuestion, type StageId } from '@idealize/schemas';
import { V2_PREFIX } from '../prompts/v2-blocking.js';
import { block } from '../specialist.js';
import { projectGraph } from './rules.js';
import { answeredQuestions, projectDigest, type Validator } from './validator.js';

/**
 * V2 BlockingGate — clasifica los huecos de información.
 *
 * No tiene mitad determinista: decidir si la falta de una respuesta rompe la
 * especificación es exactamente el juicio que no se puede escribir con reglas.
 * Lo que sí es determinista es el efecto: `unresolvedBlockers` en el estado
 * detiene el grafo, y eso ya estaba implementado desde ID-12.
 */
export const v2BlockingGate: Validator<typeof V2Input> = {
  contract: V2_BlockingGate,
  stablePrefix: V2_PREFIX,

  buildInput({ stage, state, candidate }) {
    return V2Input.parse({ stage, state, candidate });
  },

  renderUserContent(input) {
    // Solo lo aprobado: el candidato va completo más abajo.
    const graph = projectGraph(input.stage, input.state, null);
    const respondidas = answeredQuestions(input.state);

    return [
      `# Etapa en curso: ${input.stage}`,
      '',
      projectDigest(graph) || 'Todavía no hay etapas aprobadas.',
      '',
      '## Candidato de la etapa en curso',
      '',
      block('Candidato', input.candidate),
      '',
      '## Decisiones que el usuario ya tomó',
      '',
      respondidas.length === 0
        ? 'Ninguna todavía.'
        : respondidas
            .map((question) => `- ${question.question}\n  Respuesta: ${question.answer}`)
            .join('\n'),
      '',
      'No vuelvas a preguntar nada de lo anterior. Clasifica solo los huecos que quedan.',
    ].join('\n');
  },
};

/**
 * Preguntas que el usuario todavía no vio, ancladas a la etapa que las produjo.
 *
 * Se descartan las que repiten un id ya presente en el estado: si la persona ya
 * respondió `multi-organizacion`, que V2 la vuelva a proponer no puede volver a
 * detener la corrida.
 */
export function newQuestions(
  proposed: readonly OpenQuestion[],
  known: readonly OpenQuestion[],
  stage: StageId,
): OpenQuestion[] {
  const respondidas = new Set(
    known.filter((question) => question.answer !== null).map((question) => question.id),
  );
  return proposed
    .filter((question) => !respondidas.has(question.id))
    .map((question) => ({ ...question, stage }));
}
