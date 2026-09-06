import { T1Input, T1Output, T1_UnitTest } from '@idealize/schemas';
import type { T1Input as T1InputType, T1Output as T1OutputType } from '@idealize/schemas';
import type { LlmRouter } from '@idealize/llm';
import { MUTANTS, mutantsForFile, type Mutant } from './mutants.js';
import { T1_PREFIX } from './prompt.js';

export interface T1Target {
  /** Ruta del módulo, relativa a la raíz del monorepo. */
  path: string;
  source: string;
}

export interface GenerateTestsArgs {
  target: T1Target;
  existingTests?: readonly { path: string; source: string }[];
  /** Mutantes a ofrecer. Por defecto, los que tocan el módulo bajo prueba. */
  mutants?: readonly Mutant[];
}

/** Bloque de código para el mensaje, con su ruta como encabezado. */
function archivo(path: string, source: string): string {
  return `### ${path}\n\n\`\`\`ts\n${source}\n\`\`\`\n`;
}

export const t1UnitTest = {
  contract: T1_UnitTest,
  stablePrefix: T1_PREFIX,

  buildInput(args: GenerateTestsArgs) {
    const mutantes = args.mutants ?? mutantsForFile(args.target.path);
    return T1Input.parse({
      target: args.target,
      existingTests: args.existingTests ?? [],
      mutants: mutantes.map((mutant) => ({
        id: mutant.id,
        description: mutant.description,
        hint: mutant.hint,
      })),
    });
  },

  renderUserContent(input: T1InputType): string {
    return [
      '# Módulo bajo prueba',
      '',
      archivo(input.target.path, input.target.source),
      '',
      '# Tests que ya existen',
      '',
      input.existingTests.length === 0
        ? 'Ninguno todavía.'
        : input.existingTests
            .map((test) => archivo(test.path, test.source))
            .join('\n'),
      '',
      '# Mutantes vigentes sobre este módulo',
      '',
      input.mutants.length === 0
        ? 'Ninguno declarado: propón casos igualmente, pero déjalo dicho en `notCovered`.'
        : input.mutants
            .map(
              (mutant) =>
                `- **${mutant.id}**: ${mutant.description}\n  Lo mata: ${mutant.hint}`,
            )
            .join('\n'),
      '',
      'Escribe los archivos de test que faltan. Declara en `killsMutants` los mutantes que tus casos hacen fallar, y solo esos.',
    ].join('\n');
  },
};

/** Pide a T1 los tests de un módulo. La verificación es un paso aparte. */
export async function generateTests(
  router: LlmRouter,
  args: GenerateTestsArgs,
): Promise<T1OutputType> {
  const input = t1UnitTest.buildInput(args);
  const { data } = await router.invoke({
    agentId: 'T1_UNITTEST',
    stablePrefix: t1UnitTest.stablePrefix,
    userContent: t1UnitTest.renderUserContent(input),
    outputSchema: T1Output,
  });
  return data;
}

/** Todos los mutantes del catálogo, para el CLI. */
export { MUTANTS };
