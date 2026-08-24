import {
  createInitialProjectState,
  type ApiSpec,
  type DataModel,
  type DiscoveryOutput,
  type ProjectState,
} from '@idealize/schemas';

import a1Rotacion from './golden/a1/rotacion-soporte.output.json' with { type: 'json' };
import a1RotacionInput from './golden/a1/rotacion-soporte.input.json' with { type: 'json' };
import a1Taller from './golden/a1/taller-repuestos.output.json' with { type: 'json' };
import a1TallerInput from './golden/a1/taller-repuestos.input.json' with { type: 'json' };
import a2Rotacion from './golden/a2/rotacion-soporte.output.json' with { type: 'json' };
import a3Rotacion from './golden/a3/rotacion-soporte.output.json' with { type: 'json' };
import a4Rotacion from './golden/a4/rotacion-soporte.output.json' with { type: 'json' };

export const RUN_ID = '77777777-7777-4777-8777-777777777777';
export const PROJECT_ID = '88888888-8888-4888-8888-888888888888';
export const USER_ID = '99999999-9999-4999-8999-999999999999';
export const NOW = '2026-08-24T10:00:00.000Z';

export interface GoldenCase {
  id: string;
  title: string;
  rawIdea: string;
}

export const GOLDEN = {
  a1: [
    { input: a1RotacionInput as GoldenCase, output: a1Rotacion },
    { input: a1TallerInput as GoldenCase, output: a1Taller },
  ],
  a2: a2Rotacion,
  a3: a3Rotacion,
  a4: a4Rotacion,
} as const;

const provenance = (producedBy: string) => ({
  producedBy,
  runId: RUN_ID,
  at: NOW,
  editedByHuman: false,
  editedBy: null,
});

/**
 * Estado con las secciones indicadas ya aprobadas, para poder ejercitar a un
 * especialista que depende de etapas anteriores.
 */
export function stateWith(
  sections: {
    discovery?: unknown;
    dataModel?: unknown;
    apiSpec?: unknown;
  } = {},
  overrides: { title?: string; rawIdea?: string } = {},
): ProjectState {
  const base = createInitialProjectState({
    projectId: PROJECT_ID,
    runId: RUN_ID,
    title: overrides.title ?? a1RotacionInput.title,
    rawIdea: overrides.rawIdea ?? a1RotacionInput.rawIdea,
    createdBy: USER_ID,
    now: NOW,
  });

  return {
    ...base,
    discovery: sections.discovery
      ? { value: sections.discovery as DiscoveryOutput, provenance: provenance('A1_DISCOVERY') }
      : null,
    dataModel: sections.dataModel
      ? { value: sections.dataModel as DataModel, provenance: provenance('A2_DATAMODEL') }
      : null,
    apiSpec: sections.apiSpec
      ? { value: sections.apiSpec as ApiSpec, provenance: provenance('A3_APIDESIGNER') }
      : null,
  };
}

/** Estado con todas las etapas previas aprobadas desde el golden set. */
export function fullState(): ProjectState {
  return stateWith({
    discovery: GOLDEN.a1[0].output,
    dataModel: GOLDEN.a2,
    apiSpec: GOLDEN.a3,
  });
}

/** Copia profunda, para mutar un golden sin contaminar los otros tests. */
export function clone<T>(value: T): T {
  return structuredClone(value);
}
