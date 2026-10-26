import { CopilotInput, CopilotReply } from '../copilot.js';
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
