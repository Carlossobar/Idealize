import { V1Input, V1_Consistency, ValidationVerdict } from '@idealize/schemas';
import type { ConsistencyFinding } from '@idealize/schemas';
import { V1_PREFIX } from '../prompts/v1-consistency.js';
import { block } from '../specialist.js';
import { projectGraph } from './rules.js';
import { projectDigest, type Validator } from './validator.js';

/**
 * V1 ConsistencyValidator — la mitad semántica.
 *
 * La otra mitad —en realidad bastante más de la mitad: catorce reglas contra un
 * puñado de contradicciones que solo se ven leyendo— vive en `rules.ts` y corre
 * antes que esto, sin gastar un token. Acá solo llega el residuo.
 */
export const v1Consistency: Validator<typeof V1Input> = {
  contract: V1_Consistency,
  stablePrefix: V1_PREFIX,

  buildInput({ stage, state, candidate, deterministicFindings }) {
    return V1Input.parse({ stage, state, candidate, deterministicFindings });
  },

  renderUserContent(input) {
    const graph = projectGraph(input.stage, input.state, input.candidate);

    return [
      `# Etapa en curso: ${input.stage}`,
      '',
      'Las secciones de abajo son el estado aprobado, con la etapa en curso ya sustituida por el candidato que estás validando. Todo lo aprobado es vinculante.',
      '',
      projectDigest(graph),
      '',
      '## Candidato de la etapa en curso',
      '',
      'Es la salida que estás validando. Todavía no fue aprobada.',
      '',
      block('Candidato', input.candidate),
      '',
      '## Hallazgos que las reglas deterministas ya encontraron',
      '',
      input.deterministicFindings.length === 0
        ? 'Ninguno: las referencias cruzadas están completas. No busques ids colgantes, ya se comprobaron todos.'
        : [
            'No los repitas ni busques más de lo mismo. Están acá para que sepas qué terreno ya está cubierto:',
            '',
            ...input.deterministicFindings.map(
              (finding: ConsistencyFinding) => `- [${finding.code}] ${finding.message}`,
            ),
          ].join('\n'),
      '',
      'Reporta únicamente las contradicciones semánticas que quedan. Si no hay ninguna, devuelve `passed: true` con `findings` vacío.',
    ].join('\n');
  },
};

/**
 * Combina el veredicto determinista con el semántico.
 *
 * `passed` es del conjunto, no de cada mitad: un `warning` semántico no puede
 * volver a poner en verde una etapa que las reglas rechazaron, y un hallazgo
 * determinista de severidad `warning` no la detiene.
 */
export function mergeVerdicts(
  deterministic: ConsistencyFinding[],
  semantic: ValidationVerdict | null,
): ValidationVerdict {
  const findings = [...deterministic, ...(semantic?.findings ?? [])];
  return ValidationVerdict.parse({
    passed: !findings.some((finding) => finding.severity === 'error'),
    findings,
    openQuestions: semantic?.openQuestions ?? [],
  });
}
