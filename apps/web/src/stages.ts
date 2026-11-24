import { STAGE_ORDER, type StageId } from '@idealize/schemas';

export { STAGE_ORDER };

/** Nombre corto de cada etapa para la interfaz. */
export const STAGE_LABEL: Record<StageId, string> = {
  'problem-definition': 'Problema',
  'target-users': 'Usuarios',
  'mvp-scope': 'Alcance del MVP',
  'data-model': 'Modelo de datos',
  'api-design': 'API',
  'frontend-design': 'Frontend',
  architecture: 'Arquitectura',
  'unit-tests': 'Tests unitarios',
  'final-review': 'Revisión final',
};

/** Nombre de una palabra, para el stepper. */
export const STAGE_SHORT: Record<StageId, string> = {
  'problem-definition': 'Problema',
  'target-users': 'Usuarios',
  'mvp-scope': 'Alcance',
  'data-model': 'Datos',
  'api-design': 'API',
  'frontend-design': 'Frontend',
  architecture: 'Arquitectura',
  'unit-tests': 'Tests',
  'final-review': 'Revisión',
};

/** Sección aprobada que cubre cada etapa: así se sabe qué etapas ya quedaron listas. */
export const SECTION_OF_STAGE: Record<StageId, string> = {
  'problem-definition': 'discovery',
  'target-users': 'discovery',
  'mvp-scope': 'discovery',
  'data-model': 'dataModel',
  'api-design': 'apiSpec',
  'frontend-design': 'uxSpec',
  architecture: 'architecture',
  'unit-tests': 'unitTests',
  'final-review': 'documents',
};
