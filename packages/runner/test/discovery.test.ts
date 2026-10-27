import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  addDocument,
  auditForProject,
  createPool,
  createProject,
  createUser,
  findArtifact,
  findRun,
  loadMigrations,
  migrateUp,
  resumeRun,
  setRunStatus,
  startRun,
  type Pool,
} from '@idealize/db';
import { createCheckpointer, readPendingGate, type StageExecution } from '@idealize/graph';
import { CostLedger, LlmRouter, loadRouterConfig } from '@idealize/llm';
import type { LlmRequest, LlmResponse, LlmTransport } from '@idealize/llm';
import {
  LlmStageExecution,
  V1_PREFIX,
  V2_PREFIX,
  a1Discovery,
  a2DataModel,
} from '@idealize/agents';
import type { GateDecision, RunCommand, ValidationVerdict } from '@idealize/schemas';
import { processRunCommand, type RunProcessorDeps } from '../src/index.js';

import a1Salida from '../../agents/test/golden/a1/pedidos-colaciones.output.json' with { type: 'json' };
import a1Entrada from '../../agents/test/golden/a1/pedidos-colaciones.input.json' with { type: 'json' };
import a2Salida from '../../agents/test/golden/a2/pedidos-colaciones.output.json' with { type: 'json' };

/**
 * ID-99: A1 y V2 conectados al flujo API → worker, sin llave de API.
 *
 * Los comandos los produce el mismo código que usa la API (`startRun` y
 * `resumeRun` encolan el `RunCommand`), y los consume el procesador que va a
 * correr dentro del worker. Lo único falso es el transporte del LLM: los
 * agentes, los validadores, el grafo, el checkpointer y la base son reales.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'db', 'migrations');

const APRUEBA: ValidationVerdict = { passed: true, findings: [], openQuestions: [] };

/** Responde según el prefijo estable del agente que llama, y cuenta las llamadas. */
class TransporteFalso implements LlmTransport {
  readonly llamadas = new Map<string, number>();
  /** Mensajes que recibió A1, para ver qué contexto le llegó. */
  readonly mensajesA1: string[] = [];

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    const prefijo = request.system[0]!.text;
    const respuestas = new Map<string, [string, unknown]>([
      [a1Discovery.stablePrefix, ['A1', a1Salida]],
      [a2DataModel.stablePrefix, ['A2', a2Salida]],
      [V1_PREFIX, ['V1', APRUEBA]],
      [V2_PREFIX, ['V2', APRUEBA]],
    ]);
    const respuesta = respuestas.get(prefijo);
    if (respuesta === undefined) throw new Error('Agente no previsto en este test');

    const [agente, salida] = respuesta;
    if (agente === 'A1') this.mensajesA1.push(request.userContent);
    this.llamadas.set(agente, (this.llamadas.get(agente) ?? 0) + 1);
    return {
      parsedOutput: salida as z.infer<TSchema>,
      usage: {
        inputTokens: 4_000,
        outputTokens: 2_000,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
      stopReason: 'end_turn',
      refusalCategory: null,
      model: request.model,
    };
  }
}

describe.skipIf(!DATABASE_URL)('A1 Discovery de punta a punta: API → cola → worker', () => {
  let pool: Pool;
  let checkpointer: RunProcessorDeps['checkpointer'];
  let usuario: string;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    checkpointer = await createCheckpointer({ connectionString: DATABASE_URL });
    usuario = (
      await createUser(pool, {
        email: `discovery-${randomUUID().slice(0, 8)}@uai.cl`,
        displayName: 'Dueña del proyecto',
        passwordHash: 'scrypt$x$y',
      })
    ).id;
  });

  afterAll(async () => {
    await (checkpointer as { end?: () => Promise<void> }).end?.();
    await pool?.end();
  });

  /** Lo que la API deja en la cola, en orden. */
  const cola: RunCommand[] = [];

  const ejecucionLlm = () => {
    const transporte = new TransporteFalso();
    const router = new LlmRouter(
      transporte,
      loadRouterConfig({}),
      new CostLedger(randomUUID(), 500_000),
    );
    return { transporte, execution: new LlmStageExecution(router) };
  };

  /** Lo que hace el worker con cada mensaje: un grafo nuevo por comando, como un proceso nuevo. */
  const procesar = (execution: StageExecution) =>
    processRunCommand({ pool, checkpointer, execution }, cola.shift());

  const iniciar = async () => {
    const proyecto = await createProject(pool, {
      title: a1Entrada.title,
      rawIdea: a1Entrada.rawIdea,
      ownerId: usuario,
    });
    const corrida = await startRun(pool, {
      projectId: proyecto.id,
      startedBy: usuario,
      enqueue: async (runId) => {
        cola.push({ type: 'start', runId, projectId: proyecto.id });
      },
    });
    return { projectId: proyecto.id, runId: corrida.id };
  };

  /** Lo que hace `POST …/aprobacion` en la API. */
  const aprobar = async (ids: { projectId: string; runId: string }, decision: GateDecision) => {
    const gate = await readPendingGate(checkpointer, ids.runId);
    const reanudada = await resumeRun(pool, {
      ...ids,
      actorId: usuario,
      action: 'run.approved',
      stageDecision: { stage: gate!.stage, decision: 'approved' },
      enqueue: async (runId) => {
        cola.push({ type: 'resume', runId, projectId: ids.projectId, decision });
      },
    });
    expect(reanudada).not.toBeNull();
  };

  it('por pasos: cada comando corre un solo paso con modelo y la corrida sigue con continue', async () => {
    const { transporte, execution } = ejecucionLlm();
    const ids = await iniciar();
    const porPasos = (command: RunCommand | undefined) =>
      processRunCommand({ pool, checkpointer, execution, stepped: true }, command);
    const continuar = { type: 'continue', ...ids } as const;

    // start: solo A1. La corrida vuelve a la cola, todavía sin validar.
    expect(await porPasos(cola.shift())).toEqual({ status: 'continuing', savedSections: [] });
    expect((await findRun(pool, ids.projectId, ids.runId))!.status).toBe('queued');
    expect(transporte.llamadas.get('A1')).toBe(1);
    expect(transporte.llamadas.get('V1')).toBeUndefined();

    // continue: V1 y V2. Queda entre el validador y el gate.
    expect(await porPasos(continuar)).toEqual({ status: 'continuing', savedSections: [] });
    expect(transporte.llamadas.get('V1')).toBe(1);
    expect(await readPendingGate(checkpointer, ids.runId)).toBeNull();

    // continue: llega al gate, sin otra llamada al modelo.
    expect(await porPasos(continuar)).toEqual({ status: 'waiting', savedSections: [] });
    expect(await readPendingGate(checkpointer, ids.runId)).toMatchObject({
      type: 'approve-stage',
      stage: 'problem-definition',
    });
    expect(transporte.llamadas.get('A1')).toBe(1);
  });

  it('un continue de una corrida que no está en cola se descarta', async () => {
    const { execution } = ejecucionLlm();
    const ids = await iniciar();
    cola.shift();
    await setRunStatus(pool, ids.runId, 'waiting');
    expect(
      await processRunCommand(
        { pool, checkpointer, execution, stepped: true },
        { type: 'continue', ...ids },
      ),
    ).toEqual({ status: 'ignored', reason: 'la corrida no estaba en cola' });
  });

  it('corre A1 y V2, aprueba las tres etapas y guarda el Discovery aprobado', async () => {
    const { transporte, execution } = ejecucionLlm();
    const ids = await iniciar();

    // start: A1 produce, V1 y V2 validan, y el grafo se detiene en el primer gate.
    expect(await procesar(execution)).toEqual({ status: 'waiting', savedSections: [] });
    expect((await findRun(pool, ids.projectId, ids.runId))!.status).toBe('waiting');

    const gate = await readPendingGate(checkpointer, ids.runId);
    expect(gate).toMatchObject({ type: 'approve-stage', stage: 'problem-definition' });
    if (gate?.type !== 'approve-stage') throw new Error('se esperaba un gate de aprobación');
    expect(gate.candidate).toMatchObject({ problem: { statement: a1Salida.problem.statement } });

    expect(transporte.llamadas.get('A1')).toBe(1);
    expect(transporte.llamadas.get('V2')).toBeGreaterThan(0);

    // Las dos primeras aprobaciones todavía no completan la sección.
    for (const etapa of ['target-users', 'mvp-scope']) {
      await aprobar(ids, { type: 'approve', by: usuario });
      expect(await procesar(execution)).toEqual({ status: 'waiting', savedSections: [] });
      expect(await readPendingGate(checkpointer, ids.runId)).toMatchObject({ stage: etapa });
      expect(await findArtifact(pool, ids.projectId, 'discovery')).toBeNull();
    }

    // La tercera sí: se guarda el Discovery y el grafo sigue a A2.
    await aprobar(ids, { type: 'approve', by: usuario, comment: 'Listo el alcance' });
    expect(await procesar(execution)).toEqual({ status: 'waiting', savedSections: ['discovery'] });
    expect(await readPendingGate(checkpointer, ids.runId)).toMatchObject({ stage: 'data-model' });

    const discovery = await findArtifact(pool, ids.projectId, 'discovery');
    expect(discovery).toMatchObject({
      version: 1,
      producedBy: 'A1_DISCOVERY',
      runId: ids.runId,
      approvedBy: usuario,
      editedByHuman: false,
    });
    expect(discovery!.content).toMatchObject({
      problem: { statement: a1Salida.problem.statement },
      mvpScope: { assumptions: a1Salida.mvpScope.assumptions },
    });

    // A1 cubre las tres etapas con una sola llamada.
    expect(transporte.llamadas.get('A1')).toBe(1);
    expect(transporte.llamadas.get('A2')).toBe(1);

    const acciones = (await auditForProject(pool, ids.projectId)).map((e) => e.action);
    expect(acciones).toContain('artifact.approved');
  });

  it('una edición manual en el gate queda guardada con su autor', async () => {
    const { execution } = ejecucionLlm();
    const ids = await iniciar();
    await procesar(execution);

    await aprobar(ids, { type: 'approve', by: usuario });
    await procesar(execution);
    await aprobar(ids, { type: 'approve', by: usuario });
    await procesar(execution);

    const editado = structuredClone(a1Salida);
    editado.mvpScope.assumptions = [
      ...editado.mvpScope.assumptions,
      'Se asume que el casino puede cerrar pedidos antes de las 11 un día festivo.',
    ];
    await aprobar(ids, { type: 'approve', by: usuario, edited: editado });
    await procesar(execution);

    const discovery = await findArtifact(pool, ids.projectId, 'discovery');
    expect(discovery).toMatchObject({ editedByHuman: true, editedBy: usuario });
    expect((discovery!.content as typeof a1Salida).mvpScope.assumptions).toHaveLength(
      a1Salida.mvpScope.assumptions.length + 1,
    );
  });

  it('un mensaje repetido se descarta sin volver a llamar a los agentes', async () => {
    const { transporte, execution } = ejecucionLlm();
    const ids = await iniciar();
    const comando = cola[0]!;

    await procesar(execution);
    cola.push(comando);
    expect(await procesar(execution)).toEqual({
      status: 'ignored',
      reason: 'la corrida no estaba en cola',
    });
    expect(transporte.llamadas.get('A1')).toBe(1);
    expect((await findRun(pool, ids.projectId, ids.runId))!.status).toBe('waiting');
  });

  it('si un agente falla, la corrida queda fallida y el motivo en la bitácora', async () => {
    const rota: StageExecution = {
      runSpecialist: () => Promise.reject(new Error('el proveedor no responde')),
      validate: () => Promise.reject(new Error('no debería llegar acá')),
    };
    const ids = await iniciar();

    expect(await procesar(rota)).toEqual({ status: 'failed', error: 'el proveedor no responde' });
    expect((await findRun(pool, ids.projectId, ids.runId))!.status).toBe('failed');
    const fallo = (await auditForProject(pool, ids.projectId)).find(
      (e) => e.action === 'run.failed',
    );
    expect(fallo?.detail).toMatchObject({ error: 'el proveedor no responde' });
  });

  it('no ejecuta un comando de otro proyecto aunque la corrida exista', async () => {
    const { execution } = ejecucionLlm();
    const ids = await iniciar();
    cola[cola.length - 1] = { type: 'start', runId: ids.runId, projectId: randomUUID() };

    expect(await procesar(execution)).toMatchObject({ status: 'failed' });
  });

  it('A1 recibe los documentos del proyecto; los que llegan después esperan a la próxima corrida', async () => {
    const { transporte, execution } = ejecucionLlm();
    const ids = await iniciar();
    const subir = (name: string, text: string) =>
      addDocument(pool, {
        projectId: ids.projectId,
        name,
        mediaType: 'text/markdown',
        content: Buffer.from(text),
        extractedText: text,
        uploadedBy: usuario,
      });

    await subir('acta.md', 'RRHH descuenta los almuerzos por planilla a fin de mes.');
    await procesar(execution);
    await subir('tarde.md', 'Este llegó con la corrida ya andando.');

    expect(transporte.mensajesA1).toHaveLength(1);
    expect(transporte.mensajesA1[0]).toContain('### acta.md');
    expect(transporte.mensajesA1[0]).toContain('RRHH descuenta los almuerzos');
    expect(transporte.mensajesA1[0]).not.toContain('tarde.md');
  });

  it('ignora un mensaje que no es un comando', async () => {
    const { execution } = ejecucionLlm();
    expect(
      await processRunCommand({ pool, checkpointer, execution }, { type: 'borrar-todo' }),
    ).toEqual({ status: 'ignored', reason: 'el mensaje no es un comando válido' });
  });
});
