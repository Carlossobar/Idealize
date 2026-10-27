import { z } from 'zod';
import { StageId } from '../stages.js';
import { ValidationVerdict } from '../quality.js';
import { ProjectState } from '../project-state.js';
import { defineAgent } from './contracts.js';

/**
 * V1 ConsistencyValidator — recibe el estado aprobado hasta ahora más la salida
 * candidata de la etapa en curso. Al menos el 70% de sus reglas son código
 * determinista que recorre el grafo (un endpoint que toca una entidad
 * inexistente, una pantalla que consume un endpoint que nadie declaró); solo el
 * residuo semántico llega al LLM, que es por qué corre en Haiku.
 */
export const V1Input = z.object({
  stage: StageId,
  state: ProjectState,
  /** Salida del especialista, aún sin incorporar al estado. */
  candidate: z.unknown(),
  /** Hallazgos que las reglas deterministas ya encontraron. */
  deterministicFindings: ValidationVerdict.shape.findings,
});

export const V1_Consistency = defineAgent({
  id: 'V1_CONSISTENCY',
  kind: 'validator',
  // Sin `final-review`: los documentos vuelcan secciones que ya pasaron por
  // aquí, y lo que A6 redacta se revisa con sus referencias en el postcheck.
  stages: [
    'problem-definition',
    'target-users',
    'mvp-scope',
    'data-model',
    'api-design',
    'frontend-design',
    'architecture',
  ],
  defaultModel: 'claude-haiku-5-5',
  defaultEffort: 'low',
  description:
    'Detecta contradicciones entre etapas. Corre después de las reglas deterministas y solo resuelve el residuo semántico.',
  input: V1Input,
  output: ValidationVerdict,
});

/**
 * V2 BlockingGate — clasifica los huecos de información. Es el agente del que
 * depende el criterio de evaluación "no asumir información crítica".
 */
export const V2Input = z.object({
  stage: StageId,
  state: ProjectState,
  candidate: z.unknown(),
});

export const V2_BlockingGate = defineAgent({
  id: 'V2_BLOCKING',
  kind: 'validator',
  // Solo las etapas donde aparecen decisiones que son del usuario: qué
  // problema, para quién y con qué alcance, qué datos se guardan y quién puede
  // pedir qué. El frontend y la arquitectura se derivan de lo ya decidido, y
  // V1 sigue revisando que no lo contradigan. Usuarios y alcance quedan porque
  // A1 vuelve a correr si se rechazan.
  stages: ['problem-definition', 'target-users', 'mvp-scope', 'data-model', 'api-design'],
  defaultModel: 'claude-sonnet-5-5',
  defaultEffort: 'low',
  description:
    'Clasifica huecos de información en bloqueantes o diferibles y detiene el avance si quedan bloqueantes sin responder.',
  input: V2Input,
  output: ValidationVerdict,
});
