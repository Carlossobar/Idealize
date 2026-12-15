import { CopilotInput, CopilotReply } from '../copilot.js';
import { ProjectTitleInput, ProjectTitleReply, SourceBriefContent, SourceBriefInput } from '../sources.js';
import { STAGE_ORDER } from '../stages.js';
import { defineAgent } from './contracts.js';

/**
 * C1 Copiloto: responde preguntas sobre el proyecto y sugiere cambios en
 * cualquier etapa. Es conversación, no producción: Sonnet alcanza y responde
 * rápido, que es lo que pide un chat.
 */
export const C1_Copilot = defineAgent({
  id: 'C1_COPILOT',
  kind: 'assistant',
  stages: STAGE_ORDER,
  defaultModel: 'claude-sonnet-5-5',
  defaultEffort: 'low',
  description:
    'Conversa sobre el proyecto: responde preguntas, explica decisiones de los agentes y sugiere cambios que una persona decide si devolver al agente.',
  input: CopilotInput,
  output: CopilotReply,
});

/**
 * C2 Titulador: resume la idea del proyecto en un título corto. Es una tarea
 * de una línea: Haiku alcanza y cuesta casi nada.
 */
export const C2_Titler = defineAgent({
  id: 'C2_TITLER',
  kind: 'assistant',
  stages: STAGE_ORDER,
  defaultModel: 'claude-haiku-5-5',
  defaultEffort: 'low',
  defaultMaxTokens: 64_000,
  description: 'Propone un título corto (3 a 6 palabras) que resume la idea del proyecto.',
  input: ProjectTitleInput,
  output: ProjectTitleReply,
});

/**
 * S1 Fuentes: lee los documentos y enlaces de referencia y escribe un brief
 * con citas —definición, arquitectura y estilo visual— que alimenta a A1, A5
 * y A4. Leer y sintetizar varias fuentes pide algo de razonamiento: Sonnet.
 */
export const S1_Sources = defineAgent({
  id: 'S1_SOURCES',
  kind: 'assistant',
  stages: STAGE_ORDER,
  defaultModel: 'claude-sonnet-5-5',
  defaultEffort: 'medium',
  description:
    'Lee las fuentes de referencia del proyecto y escribe un brief con citas sobre la definición, la arquitectura y el estilo visual.',
  input: SourceBriefInput,
  output: SourceBriefContent,
});
