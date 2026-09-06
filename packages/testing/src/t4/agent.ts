import { T4Input, T4Output, T4_AgentEval } from '@idealize/schemas';
import type { AgentId, T4Input as T4InputType } from '@idealize/schemas';
import type { LlmRouter } from '@idealize/llm';
import { rubricFor, type Criterion } from './rubric.js';
import { T4_PREFIX } from './prompt.js';

export interface JudgeArgs {
  evaluatedAgentId: AgentId;
  caseId: string;
  rawIdea: string;
  /** Contexto aprobado que el agente recibió. */
  context: unknown;
  output: unknown;
  rubric?: readonly Criterion[];
}

function bloque(titulo: string, payload: unknown): string {
  return `## ${titulo}\n\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\`\n`;
}

export const t4AgentEval = {
  contract: T4_AgentEval,
  stablePrefix: T4_PREFIX,

  buildInput(args: JudgeArgs) {
    return T4Input.parse({
      evaluatedAgentId: args.evaluatedAgentId,
      caseId: args.caseId,
      rawIdea: args.rawIdea,
      context: args.context,
      output: args.output,
      rubric: args.rubric ?? rubricFor(args.evaluatedAgentId),
    });
  },

  renderUserContent(input: T4InputType): string {
    return [
      `# Evaluación de ${input.evaluatedAgentId} sobre el caso "${input.caseId}"`,
      '',
      '## Idea original del usuario',
      '',
      input.rawIdea,
      '',
      bloque('Contexto aprobado que recibió el agente', input.context),
      bloque('Salida a evaluar', input.output),
      '## Rúbrica',
      '',
      ...input.rubric.map((criterio) =>
        [
          `### ${criterio.id} — ${criterio.name} (peso ${criterio.weight})`,
          '',
          criterio.description,
          '',
          `- **1**: ${criterio.anchors.low}`,
          `- **5**: ${criterio.anchors.high}`,
          '',
        ].join('\n'),
      ),
      'Puntúa cada criterio con su evidencia. Recuerda que el punto de partida es 3.',
    ].join('\n');
  },
};

/** Pide a T4 el puntaje de una salida contra su rúbrica. */
export async function judge(router: LlmRouter, args: JudgeArgs): Promise<T4Output> {
  const input = t4AgentEval.buildInput(args);
  const { data } = await router.invoke({
    agentId: 'T4_AGENTEVAL',
    stablePrefix: t4AgentEval.stablePrefix,
    userContent: t4AgentEval.renderUserContent(input),
    outputSchema: T4Output,
  });
  return data;
}
