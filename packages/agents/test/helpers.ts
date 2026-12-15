import {
  createInitialProjectState,
  type ApiSpec,
  type ArchitectureDecision,
  type DataModel,
  type DiscoveryOutput,
  type GeneratedDocuments,
  type ProjectState,
  type UnitTestPlan,
  type UxSpec,
} from '@idealize/schemas';

import a1Rotacion from './golden/a1/rotacion-soporte.output.json' with { type: 'json' };
import a1RotacionInput from './golden/a1/rotacion-soporte.input.json' with { type: 'json' };
import a1Taller from './golden/a1/taller-repuestos.output.json' with { type: 'json' };
import a1TallerInput from './golden/a1/taller-repuestos.input.json' with { type: 'json' };
import a1Reservas from './golden/a1/reservas-salas-estudio.output.json' with { type: 'json' };
import a1ReservasInput from './golden/a1/reservas-salas-estudio.input.json' with { type: 'json' };
import a1Colaciones from './golden/a1/pedidos-colaciones.output.json' with { type: 'json' };
import a1ColacionesInput from './golden/a1/pedidos-colaciones.input.json' with { type: 'json' };
import a1Voluntariado from './golden/a1/voluntariado-ong.output.json' with { type: 'json' };
import a1VoluntariadoInput from './golden/a1/voluntariado-ong.input.json' with { type: 'json' };
import a2Rotacion from './golden/a2/rotacion-soporte.output.json' with { type: 'json' };
import a2Taller from './golden/a2/taller-repuestos.output.json' with { type: 'json' };
import a2Reservas from './golden/a2/reservas-salas-estudio.output.json' with { type: 'json' };
import a2Colaciones from './golden/a2/pedidos-colaciones.output.json' with { type: 'json' };
import a2Voluntariado from './golden/a2/voluntariado-ong.output.json' with { type: 'json' };
import a3Rotacion from './golden/a3/rotacion-soporte.output.json' with { type: 'json' };
import a4Rotacion from './golden/a4/rotacion-soporte.output.json' with { type: 'json' };
import a5Rotacion from './golden/a5/rotacion-soporte.output.json' with { type: 'json' };
import a6Rotacion from './golden/a6/rotacion-soporte.output.json' with { type: 'json' };
import a7Rotacion from './golden/a7/rotacion-soporte.output.json' with { type: 'json' };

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
    { input: a1ReservasInput as GoldenCase, output: a1Reservas },
    { input: a1ColacionesInput as GoldenCase, output: a1Colaciones },
    { input: a1VoluntariadoInput as GoldenCase, output: a1Voluntariado },
  ],
  a2: a2Rotacion,
  /**
   * Casos de A2 (ID-117), cada uno con la salida de A1 de la que se deriva. El
   * primero es `a2`, que el resto de las etapas del golden toma como base.
   */
  a2Casos: [
    { id: 'rotacion-soporte', discovery: a1Rotacion, dataModel: a2Rotacion },
    { id: 'taller-repuestos', discovery: a1Taller, dataModel: a2Taller },
    { id: 'reservas-salas-estudio', discovery: a1Reservas, dataModel: a2Reservas },
    { id: 'pedidos-colaciones', discovery: a1Colaciones, dataModel: a2Colaciones },
    { id: 'voluntariado-ong', discovery: a1Voluntariado, dataModel: a2Voluntariado },
  ],
  a3: a3Rotacion,
  a4: a4Rotacion,
  a5: a5Rotacion,
  a6: a6Rotacion,
  a7: a7Rotacion,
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
    uxSpec?: unknown;
    architecture?: unknown;
    unitTests?: unknown;
    documents?: unknown;
  } = {},
  overrides: { title?: string; rawIdea?: string } = {},
): ProjectState {
  // Copias, no los objetos del golden: un test que modifica el estado no
  // puede alterar el golden para los tests que corren después.
  sections = structuredClone(sections);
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
    uxSpec: sections.uxSpec
      ? { value: sections.uxSpec as UxSpec, provenance: provenance('A4_UXDESIGNER') }
      : null,
    architecture: sections.architecture
      ? {
          value: sections.architecture as ArchitectureDecision,
          provenance: provenance('A5_ARCHITECT'),
        }
      : null,
    unitTests: sections.unitTests
      ? { value: sections.unitTests as UnitTestPlan, provenance: provenance('A7_UNITTESTS') }
      : null,
    documents: sections.documents
      ? { value: sections.documents as GeneratedDocuments, provenance: provenance('A6_DOCWRITER') }
      : null,
  };
}

/** Estado con todas las etapas previas aprobadas desde el golden set. */
export function fullState(): ProjectState {
  return stateWith({
    discovery: GOLDEN.a1[0].output,
    dataModel: GOLDEN.a2,
    apiSpec: GOLDEN.a3,
    uxSpec: GOLDEN.a4,
    architecture: GOLDEN.a5,
    unitTests: GOLDEN.a7,
  });
}

/** Copia profunda, para mutar un golden sin contaminar los otros tests. */
export function clone<T>(value: T): T {
  return structuredClone(value);
}
