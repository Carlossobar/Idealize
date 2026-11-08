import { CopilotInput, CopilotReply, type StageId } from '@idealize/schemas';
import type { LlmRouter } from '@idealize/llm';
import { block } from '../specialist.js';
import { C1_PREFIX } from './prompt.js';

/** Turnos previos que se mandan: los últimos bastan para dar continuidad. */
export const MAX_HISTORY_TURNS = 10;

/**
 * Tope por sección serializada. Un modelo de datos grande no debe dejar sin
 * espacio a la pregunta; lo que se corta queda marcado para que el modelo
 * sepa que no está viendo todo.
 */
export const MAX_SECTION_CHARS = 20_000;

/** Título del bloque de cada sección aprobada, que el modo demo también lee. */
export const approvedBlockTitle = (section: string) => `Sección aprobada: ${section}`;
export const CANDIDATE_BLOCK_TITLE = 'Propuesta en revisión';
export const SOURCES_BLOCK_TITLE = 'Fuentes de referencia del equipo';
export const STAGE_LINE = 'Etapa que la persona está mirando:';
export const QUESTION_HEADING = '## Pregunta';

function compacto(valor: unknown): string {
  const texto = JSON.stringify(valor);
  return texto.length > MAX_SECTION_CHARS
    ? `${texto.slice(0, MAX_SECTION_CHARS)}… [recortado: la sección sigue]`
    : texto;
}

/** Serializa el contexto del proyecto al mensaje de usuario. Es la parte volátil. */
export function renderCopilotContent(raw: CopilotInput): string {
  const input = CopilotInput.parse(raw);
  const historial = input.history.slice(-MAX_HISTORY_TURNS);

  const partes = [
    `# Proyecto: ${input.project.title}`,
    '',
    '## La idea, como la escribió el usuario',
    '',
    input.project.rawIdea,
    '',
    input.documentNames.length > 0
      ? `Documentos de contexto adjuntos: ${input.documentNames.join(', ')}.`
      : 'No hay documentos de contexto adjuntos.',
    '',
    `${STAGE_LINE} ${input.stage ?? 'ninguna en particular'}`,
    '',
  ];

  const secciones = Object.entries(input.approved);
  if (secciones.length === 0) partes.push('Todavía no hay etapas aprobadas.', '');
  for (const [seccion, valor] of secciones) {
    partes.push(`## ${approvedBlockTitle(seccion)}`, '', '```json', compacto(valor), '```', '');
  }

  if (input.candidate !== null) {
    partes.push(block(CANDIDATE_BLOCK_TITLE, input.candidate));
  }

  if (input.sources.length > 0) {
    partes.push(`## ${SOURCES_BLOCK_TITLE}`, '');
    for (const fuente of input.sources) {
      partes.push(`- [${fuente.n}] ${fuente.name}${fuente.url ? ` (${fuente.url})` : ''}`);
    }
    partes.push('');
    if (input.sourceBrief !== null) partes.push(block('Brief de fuentes', input.sourceBrief));
  }

  if (historial.length > 0) {
    partes.push('## Conversación hasta ahora', '');
    for (const turno of historial) {
      partes.push(`**${turno.role === 'user' ? 'Persona' : 'Copiloto'}:** ${turno.content}`, '');
    }
  }

  partes.push(QUESTION_HEADING, '', input.question);
  return partes.join('\n');
}

/** Pregunta al copiloto con el contexto del proyecto. */
export async function askCopilot(router: LlmRouter, input: CopilotInput): Promise<CopilotReply> {
  const { data } = await router.invoke({
    agentId: 'C1_COPILOT',
    stablePrefix: C1_PREFIX,
    userContent: renderCopilotContent(input),
    outputSchema: CopilotReply,
  });
  return data;
}

/** Lo que la API necesita del copiloto: un doble en los tests, el modelo en producción. */
export interface Copilot {
  ask(input: CopilotInput): Promise<CopilotReply>;
}

/** Etapa declarada en un mensaje del copiloto, o null. Lo usa el modo demo. */
export function stageFromContent(content: string): StageId | null {
  const linea = content.split('\n').find((l) => l.startsWith(STAGE_LINE));
  const valor = linea?.slice(STAGE_LINE.length).trim();
  return valor && !valor.includes(' ') ? (valor as StageId) : null;
}
