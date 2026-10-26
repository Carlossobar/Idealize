import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import {
  auditForProject,
  createPool,
  createProject,
  createUser,
  insertCopilotMessage,
  listCopilotMessages,
  loadMigrations,
  migrateUp,
} from '../src/index.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

describe.skipIf(!DATABASE_URL)('historial del copiloto', () => {
  let pool: Pool;
  let usuario: string;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    usuario = (
      await createUser(pool, {
        email: `copiloto-${randomUUID().slice(0, 8)}@uai.cl`,
        displayName: 'Curiosa',
        passwordHash: 'scrypt$x$y',
      })
    ).id;
  });

  afterAll(async () => {
    await pool?.end();
  });

  const proyecto = async () =>
    (await createProject(pool, { title: 'P', rawIdea: 'Una idea', ownerId: usuario })).id;

  it('guarda la pregunta y la respuesta con su sugerencia, en orden', async () => {
    const projectId = await proyecto();
    await insertCopilotMessage(pool, {
      projectId,
      role: 'user',
      authorId: usuario,
      stage: 'data-model',
      content: '¿Falta un índice?',
    });
    await insertCopilotMessage(pool, {
      projectId,
      role: 'assistant',
      authorId: null,
      stage: 'data-model',
      content: 'Sí, en pedido.',
      suggestion: {
        kind: 'cambio',
        title: 'Índice en pedido (fecha)',
        detail: 'Acelera el resumen.',
        changeRequest: 'Agrega un índice en pedido sobre fecha.',
      },
      followUps: ['¿Y en colaborador?'],
    });

    const mensajes = await listCopilotMessages(pool, projectId);
    expect(mensajes.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(mensajes[0]).toMatchObject({
      authorId: usuario,
      stage: 'data-model',
      suggestion: null,
      followUps: [],
    });
    expect(mensajes[1]).toMatchObject({
      authorId: null,
      suggestion: { kind: 'cambio', changeRequest: 'Agrega un índice en pedido sobre fecha.' },
      followUps: ['¿Y en colaborador?'],
    });
  });

  it('devuelve los más recientes, de más antiguo a más nuevo', async () => {
    const projectId = await proyecto();
    for (const n of [1, 2, 3]) {
      await insertCopilotMessage(pool, {
        projectId,
        role: 'user',
        authorId: usuario,
        stage: null,
        content: `mensaje ${n}`,
      });
    }
    const ultimos = await listCopilotMessages(pool, projectId, 2);
    expect(ultimos.map((m) => m.content)).toEqual(['mensaje 2', 'mensaje 3']);
  });

  it('anota las preguntas en la bitácora sin copiar el texto', async () => {
    const projectId = await proyecto();
    await insertCopilotMessage(pool, {
      projectId,
      role: 'user',
      authorId: usuario,
      stage: 'api-design',
      content: 'secreto',
    });
    await insertCopilotMessage(pool, {
      projectId,
      role: 'assistant',
      authorId: null,
      stage: 'api-design',
      content: 'respuesta',
    });

    const entradas = (await auditForProject(pool, projectId)).filter(
      (e) => e.action === 'copilot.asked',
    );
    expect(entradas).toHaveLength(1);
    expect(JSON.stringify(entradas[0]!.detail)).not.toContain('secreto');
  });

  it('el historial no se cruza entre proyectos', async () => {
    const a = await proyecto();
    const b = await proyecto();
    await insertCopilotMessage(pool, {
      projectId: a,
      role: 'user',
      authorId: usuario,
      stage: null,
      content: 'solo de A',
    });
    expect(await listCopilotMessages(pool, b)).toEqual([]);
  });
});
