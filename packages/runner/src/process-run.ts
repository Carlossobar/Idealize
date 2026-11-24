import type { Pool } from '@idealize/db';
import {
  claimRun,
  findProjectById,
  findSourceBrief,
  listArtifacts,
  listMembers,
  recordAudit,
  requeueRun,
  setRunStatus,
  sourceTextsFor,
} from '@idealize/db';
import { Command, buildIdealizeGraph, type BuildGraphOptions } from '@idealize/graph';
import {
  RunCommand,
  createInitialProjectState,
  type ArtifactSection,
  type ProjectState,
  type SourceBrief,
} from '@idealize/schemas';
import { persistApprovedSections, seedApprovedSections } from './approved-artifacts.js';

export interface RunProcessorDeps {
  pool: Pool;
  /** Postgres en producción: es lo que permite reanudar en otro proceso. */
  checkpointer: BuildGraphOptions['checkpointer'];
  /** `LlmStageExecution` con A1 a A7, V1 y V2; un doble en los tests. */
  execution: BuildGraphOptions['execution'];
  now?: () => string;
  /**
   * Procesa un solo paso con modelo por comando —el especialista o los
   * validadores— y deja el resto para un `continue`. Es para plataformas con
   * tope de duración por ejecución, como Vercel: una etapa con reintentos
   * entera no cabe en 300 s, pero cada paso sí.
   */
  stepped?: boolean;
}

/** Nodos tras los que pausa el modo por pasos: los únicos que llaman a un modelo. */
const PASOS_CON_MODELO = ['specialist', 'validate'] as const;

export type RunOutcome =
  | { status: 'ignored'; reason: string }
  | { status: 'waiting' | 'completed'; savedSections: ArtifactSection[] }
  /** Pausó entre dos pasos y volvió a la cola: falta mandar un `continue`. */
  | { status: 'continuing'; savedSections: ArtifactSection[] }
  | { status: 'failed'; error: string };

/**
 * Ejecuta un comando de la cola de corridas (ID-93).
 *
 * Es todo lo que el worker (ID-155) necesita del motor: recibe el mensaje que
 * la API encoló, lo procesa y deja la corrida en su estado siguiente. El
 * worker solo se ocupa de la cola —leer, borrar, reintentar— y no sabe nada
 * del grafo.
 *
 *   start    → arma el estado inicial con la idea del proyecto y corre el
 *              grafo hasta el primer gate.
 *   resume   → reanuda el gate con la decisión humana y corre hasta el próximo.
 *   continue → sigue desde el último paso guardado.
 *
 * En modo por pasos (`stepped`), cada comando corre un solo paso con modelo;
 * si la corrida queda entre dos pasos, vuelve a la cola y el resultado es
 * `continuing`: quien procesa la cola manda el `continue` siguiente.
 *
 * Al detenerse, guarda como artefacto cada sección que quedó aprobada y deja
 * la corrida en `waiting` (hay un gate esperando) o `completed`.
 *
 * Nunca lanza por un error del grafo o de un agente: la corrida queda en
 * `failed` con el motivo y la etapa en la bitácora. El checkpointer conserva
 * el estado hasta el último paso que terminó, así que reintentarla
 * (`retryFailedRun` + `continue`) repite solo el paso que falló.
 */
export async function processRunCommand(
  deps: RunProcessorDeps,
  mensaje: unknown,
): Promise<RunOutcome> {
  const parsed = RunCommand.safeParse(mensaje);
  if (!parsed.success) return { status: 'ignored', reason: 'el mensaje no es un comando válido' };
  const command = parsed.data;

  // Reclamarla es lo primero: un mensaje repetido o tomado por otro worker se
  // descarta acá, antes de gastar un solo token.
  const corrida = await claimRun(deps.pool, command.runId);
  if (corrida === null) {
    return { status: 'ignored', reason: 'la corrida no estaba en cola' };
  }

  const graph = buildIdealizeGraph({
    execution: conBriefVigente(deps.execution, () => findSourceBrief(deps.pool, command.projectId)),
    checkpointer: deps.checkpointer,
    ...(deps.now ? { now: deps.now } : {}),
  });
  const config = { configurable: { thread_id: command.runId } };

  try {
    if (corrida.projectId !== command.projectId) {
      throw new Error('el comando no corresponde al proyecto de la corrida');
    }

    const opciones = deps.stepped ? { ...config, interruptAfter: [...PASOS_CON_MODELO] } : config;

    if (command.type === 'resume') {
      await graph.invoke(new Command({ resume: command.decision }), opciones);
    } else if (command.type === 'start' || !(await tieneCheckpoint(graph, config))) {
      // Un `continue` sin nada guardado es una corrida que falló antes de su
      // primer paso: seguir con `null` la daría por terminada sin hacer nada.
      const inicio = { type: 'start', runId: command.runId, projectId: command.projectId } as const;
      await graph.invoke(await initialState(deps, corrida.startedBy, inicio), opciones);
    } else {
      // Sin entrada: sigue desde el último paso guardado en el checkpointer.
      await graph.invoke(null, opciones);
    }

    const snapshot = await graph.getState(config);
    const savedSections = await persistApprovedSections(
      deps.pool,
      snapshot.values as unknown as ProjectState,
    );

    if (snapshot.next.length === 0) {
      await setRunStatus(deps.pool, command.runId, 'completed');
      return { status: 'completed', savedSections };
    }
    // Un gate deja una interrupción con lo que espera; una pausa entre pasos, no.
    if (snapshot.tasks.some((tarea) => tarea.interrupts.length > 0)) {
      await setRunStatus(deps.pool, command.runId, 'waiting');
      return { status: 'waiting', savedSections };
    }
    await requeueRun(deps.pool, command.runId);
    return { status: 'continuing', savedSections };
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    const etapa = await etapaActual(graph, config);
    await setRunStatus(deps.pool, command.runId, 'failed');
    await recordAudit(deps.pool, {
      actorId: null,
      action: 'run.failed',
      entityType: 'run',
      entityId: command.runId,
      projectId: corrida.projectId,
      detail: { command: command.type, error: motivo, stage: etapa },
    });
    return { status: 'failed', error: motivo };
  }
}

/**
 * Los especialistas leen el brief de fuentes vigente al momento de correr, no
 * el que había al empezar la corrida: el brief se puede escribir o actualizar
 * mientras A1 todavía trabaja, y A4 y A5 llegan mucho después.
 */
function conBriefVigente(
  execution: RunProcessorDeps['execution'],
  leerBrief: () => Promise<SourceBrief | null>,
): RunProcessorDeps['execution'] {
  return {
    async runSpecialist(input) {
      const brief = await leerBrief();
      if (brief === null) return execution.runSpecialist(input);
      return execution.runSpecialist({
        ...input,
        state: { ...input.state, meta: { ...input.state.meta, sourceBrief: brief.content } },
      });
    },
    validate: (input) => execution.validate(input),
  };
}

type Grafo = ReturnType<typeof buildIdealizeGraph>;
type Config = { configurable: { thread_id: string } };

/** El checkpointer ya tiene algún paso de esta corrida. */
async function tieneCheckpoint(graph: Grafo, config: Config): Promise<boolean> {
  const snapshot = await graph.getState(config);
  return (snapshot.values as Partial<ProjectState> | undefined)?.meta !== undefined;
}

/** Etapa en la que quedó la corrida, para decir dónde falló. `null` si no llegó a empezar. */
async function etapaActual(graph: Grafo, config: Config): Promise<string | null> {
  try {
    const snapshot = await graph.getState(config);
    return (snapshot.values as Partial<ProjectState> | undefined)?.meta?.currentStage ?? null;
  } catch {
    return null;
  }
}

/** Estado inicial de la corrida, desde lo que el usuario escribió al crear el proyecto. */
async function initialState(
  deps: RunProcessorDeps,
  startedBy: string,
  command: Extract<RunCommand, { type: 'start' }>,
): Promise<ProjectState> {
  const proyecto = await findProjectById(deps.pool, command.projectId);
  if (proyecto === null) throw new Error('el proyecto de la corrida ya no existe');

  const [miembros, fuentes, brief] = await Promise.all([
    listMembers(deps.pool, proyecto.id),
    sourceTextsFor(deps.pool, proyecto.id),
    findSourceBrief(deps.pool, proyecto.id),
  ]);
  const inicial = createInitialProjectState({
    projectId: proyecto.id,
    runId: command.runId,
    title: proyecto.title,
    rawIdea: proyecto.rawIdea,
    // Las fuentes se toman al empezar: las que se suban durante la corrida
    // aplican a la siguiente, para que A1 no cambie de insumo a mitad de camino.
    // Los enlaces van como un documento más, y el brief al final, con sus citas.
    documents: [
      ...fuentes.map((f) => ({ name: f.kind === 'link' ? `${f.name} (${f.url})` : f.name, text: f.text })),
      ...(brief ? [{ name: 'Brief de fuentes', text: renderBriefAsText(brief) }] : []),
    ],
    createdBy: startedBy,
    memberIds: miembros.map((m) => m.userId),
    ...(deps.now ? { now: deps.now() } : {}),
  });

  // Una corrida nueva parte desde lo que ya está aprobado: las etapas con su
  // artefacto guardado no se vuelven a pagar ni a revisar.
  const sembrado = seedApprovedSections(inicial, await listArtifacts(deps.pool, proyecto.id));
  return { ...sembrado, meta: { ...sembrado.meta, sourceBrief: brief?.content ?? null } };
}

/** El brief como texto con citas, para que A1 lo lea junto a los documentos. */
function renderBriefAsText(brief: SourceBrief): string {
  const { content, sources } = brief;
  const seccion = (titulo: string, ideas: SourceBrief['content']['definition']) =>
    ideas.length === 0
      ? []
      : [`## ${titulo}`, ...ideas.map((i) => `- ${i.text} ${i.sources.map((n) => `[${n}]`).join('')}`), ''];
  return [
    content.summary,
    '',
    ...seccion('Definición', content.definition),
    ...seccion('Arquitectura', content.architecture),
    ...seccion('Estilo visual', content.visualStyle),
    ...seccion('Tensiones', content.tensions),
    '## Fuentes',
    ...sources.map((s) => `[${s.n}] ${s.name}${s.url ? ` — ${s.url}` : ''}`),
  ].join('\n');
}
