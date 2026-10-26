import { describe, expect, it } from 'vitest';
import type { Pool } from '@idealize/db';
import { MemorySaver } from '@idealize/graph';
import { InProcessRunQueue } from '../src/index.js';

describe('cola de corridas en proceso', () => {
  it('avisa del trabajo pendiente para que el proceso no se congele al responder', async () => {
    const trabajos: Promise<unknown>[] = [];
    const cola = new InProcessRunQueue({
      // Sin base de verdad: el reclamo falla y la cola lo descarta igual.
      pool: {} as Pool,
      checkpointer: new MemorySaver(),
      executionFor: () => {
        throw new Error('no debería ejecutar agentes');
      },
      keepAlive: (trabajo) => trabajos.push(trabajo),
      claimRetries: 0,
    });

    await cola.send({
      type: 'start',
      runId: '22222222-2222-4222-8222-222222222222',
      projectId: '11111111-1111-4111-8111-111111111111',
    });

    expect(trabajos).toHaveLength(1);
    await expect(trabajos[0]).resolves.toBeUndefined();
  });
});
