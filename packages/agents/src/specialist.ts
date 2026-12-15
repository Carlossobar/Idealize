import type { z } from 'zod';
import type {
  AgentContract,
  AgentFeedback,
  AgentId,
  ProjectState,
  StageId,
} from '@idealize/schemas';

/**
 * Una etapa anterior necesaria todavía no fue aprobada. Es un error de
 * programación del grafo, no del modelo: A3 nunca debería llegar a correr sin
 * un modelo de datos aprobado.
 */
export class MissingApprovedStageError extends Error {
  constructor(
    readonly agentId: AgentId,
    readonly missing: string,
  ) {
    super(`${agentId} necesita la sección "${missing}", que aún no fue aprobada.`);
    this.name = 'MissingApprovedStageError';
  }
}

/**
 * Un especialista: cómo arma su entrada desde el estado aprobado, cómo la
 * serializa al prompt y qué invariantes revisa sobre su propia salida.
 *
 * El prefijo estable no se guarda acá por comodidad: es lo que se cachea, así
 * que tiene que ser idéntico byte a byte entre corridas.
 */
export interface Specialist<
  TInput extends z.ZodType,
  TOutput extends z.ZodType,
  TStage extends z.ZodType = TOutput,
> {
  readonly contract: AgentContract<TInput, TOutput>;
  /** Etapas que este especialista cubre. */
  readonly stages: readonly StageId[];
  /** System prompt completo: SHARED_PREFIX + el prefijo del agente. */
  readonly stablePrefix: string;

  /** Proyecta el estado aprobado a la entrada tipada del agente. */
  buildInput(state: ProjectState, feedback: AgentFeedback): z.infer<TInput>;

  /** Serializa la entrada al mensaje de usuario. Es la parte volátil, no se cachea. */
  renderUserContent(input: z.infer<TInput>): string;

  /**
   * Schema de la salida de la etapa, cuando no es la del modelo. Va siempre
   * con `assemble`: hoy solo en A6, que redacta una parte de los documentos y
   * el resto lo vuelca una plantilla desde las secciones aprobadas.
   */
  readonly stageOutput?: TStage;

  /**
   * Arma la salida de la etapa con la del modelo y la entrada. Sin costo: es
   * código. A6 arma los documentos; A1 repone las partes ya aprobadas.
   */
  assemble?(output: z.infer<TOutput>, input: z.infer<TInput>): z.infer<TStage>;

  /**
   * Invariantes que el esquema Zod no puede expresar, casi todas referencias
   * cruzadas entre etapas: un endpoint que toca una entidad inexistente, una
   * pantalla que consume un endpoint que nadie declaró.
   *
   * Devuelve la lista de problemas encontrados; vacía significa que pasó. Es
   * el germen de las reglas deterministas de V1 (ID-19).
   */
  postcheck(output: z.infer<TStage>, input: z.infer<TInput>): string[];
}

/**
 * Vista de un especialista con los tipos borrados.
 *
 * `specialistForStage` devuelve una unión de especialistas, y TypeScript
 * intersecta los parámetros de los métodos de una unión, con lo que ninguna
 * entrada concreta encaja. Esta vista rompe ese nudo en el único punto donde
 * la etapa se decide en tiempo de ejecución; cada especialista conserva sus
 * tipos exactos en su propio módulo y en sus tests.
 */
export interface ErasedSpecialist {
  readonly contract: { readonly id: AgentId; readonly output: z.ZodType };
  readonly stages: readonly StageId[];
  readonly stablePrefix: string;
  buildInput(state: ProjectState, feedback: AgentFeedback): unknown;
  renderUserContent(input: never): string;
  readonly stageOutput?: z.ZodType;
  assemble?(output: never, input: never): unknown;
  postcheck(output: never, input: never): string[];
}

/** Schema contra el que se valida el candidato de la etapa. */
export function stageSchema(specialist: ErasedSpecialist): z.ZodType {
  return specialist.stageOutput ?? specialist.contract.output;
}

/** Sección aprobada o error explícito. */
export function requireSection<
  K extends
    | 'discovery'
    | 'dataModel'
    | 'apiSpec'
    | 'uxSpec'
    | 'architecture'
    | 'unitTests'
    | 'documents',
>(
  state: ProjectState,
  key: K,
  agentId: AgentId,
): NonNullable<ProjectState[K]>['value'] {
  const section = state[key];
  if (section === null) throw new MissingApprovedStageError(agentId, key);
  return section.value;
}

/** Bloque de datos serializado para el mensaje de usuario. */
export function block(title: string, payload: unknown): string {
  return `## ${title}\n\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\`\n`;
}

/** Ids que `citados` referencia y `existentes` no contiene. */
export function danglingRefs(citados: readonly string[], existentes: Set<string>): string[] {
  return citados.filter((id) => !existentes.has(id));
}

/**
 * Ideas del brief de fuentes para un especialista, con sus citas. Son
 * referencia del equipo, no contexto aprobado: el agente las considera pero
 * lo aprobado manda. Sin ideas, no agrega nada al mensaje.
 */
export function renderSourceNotes(
  titulo: string,
  notas: readonly { text: string; sources: readonly number[] }[],
): string {
  if (notas.length === 0) return '';
  return [
    `## ${titulo}`,
    '',
    'Las rescató el brief de fuentes a partir de documentos y enlaces que cargó el equipo. Son referencia, no requisitos aprobados: tómalas en cuenta cuando no contradigan el contexto aprobado.',
    '',
    ...notas.map((n) => `- ${n.text} ${n.sources.map((s) => `[${s}]`).join('')}`),
    '',
  ].join('\n');
}
