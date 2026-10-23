import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AgentOutputParseError,
  AnthropicTransport,
  CostLedger,
  JsonlAgentErrorLog,
  LlmRouter,
  MemoryAgentErrorLog,
  createAgentErrorLog,
  describeIssues,
  loadRouterConfig,
  summarizeAgentErrors,
  type AgentErrorEntry,
  type MessagesStreamClient,
} from '../src/index.js';
import { FakeTransport } from './fake-transport.js';

const RUN_ID = '55555555-5555-4555-8555-555555555555';
const Slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Debe ser kebab-case');
const OutputSchema = z.object({ reglas: z.array(z.object({ id: Slug })) });

const baseCall = {
  agentId: 'A1_DISCOVERY' as const,
  stablePrefix: 'Eres A1 Discovery.',
  userContent: 'La idea del usuario.',
  outputSchema: OutputSchema,
};

function build() {
  const transport = new FakeTransport();
  const errorLog = new MemoryAgentErrorLog();
  const router = new LlmRouter(
    transport,
    loadRouterConfig({}),
    new CostLedger(RUN_ID, 100_000),
    errorLog,
  );
  return { transport, errorLog, router };
}

function entry(overrides: Partial<AgentErrorEntry>): AgentErrorEntry {
  return {
    at: '2026-10-23T10:00:00.000Z',
    runId: RUN_ID,
    agentId: 'A1_DISCOVERY',
    model: 'claude-sonnet-5-5',
    attempt: 1,
    kind: 'schema',
    stopReason: 'end_turn',
    issues: [],
    context: {},
    ...overrides,
  };
}

describe('describeIssues', () => {
  it('anota el valor que puso el modelo en cada campo', () => {
    const salida = { reglas: [{ id: 'rn-1' }, { id: 'RN_2' }] };
    const parsed = OutputSchema.safeParse(salida);
    expect(describeIssues(parsed.error!.issues, salida)).toEqual([
      { path: 'reglas.1.id', message: 'Debe ser kebab-case', received: '"RN_2"' },
    ]);
  });

  it('recorta los valores largos', () => {
    const salida = { reglas: [{ id: 'x'.repeat(500) }] };
    const parsed = z.object({ reglas: z.array(z.object({ id: z.number() })) }).safeParse(salida);
    const [issue] = describeIssues(parsed.error!.issues, salida);
    expect(issue!.received!.length).toBeLessThanOrEqual(201);
    expect(issue!.received!.endsWith('…')).toBe(true);
  });
});

describe('registro de errores en el router', () => {
  it('anota una salida que no cumple el schema, con los valores recibidos', async () => {
    const { transport, errorLog, router } = build();
    const salida = { reglas: [{ id: 'RN-03' }] };
    transport.enqueue({ output: salida });

    const error = await router.invoke(baseCall).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentOutputParseError);
    // La salida viaja en el error, para que el grafo la reintente.
    expect((error as AgentOutputParseError).output).toEqual(salida);

    expect(errorLog.entries).toHaveLength(1);
    expect(errorLog.entries[0]).toMatchObject({
      runId: RUN_ID,
      agentId: 'A1_DISCOVERY',
      model: 'claude-sonnet-5-5',
      attempt: 1,
      kind: 'schema',
      issues: [{ path: 'reglas.0.id', received: '"RN-03"' }],
    });
  });

  it('distingue una salida cortada de una sin JSON', async () => {
    const { transport, errorLog, router } = build();
    transport.enqueue({ output: null, stopReason: 'max_tokens' });
    transport.enqueue({ output: null });
    await router.invoke(baseCall).catch(() => undefined);
    await router.invoke(baseCall).catch(() => undefined);
    expect(errorLog.entries.map((e) => e.kind)).toEqual(['truncated', 'unparseable']);
  });

  it('anota los rechazos del modelo', async () => {
    const { transport, errorLog, router } = build();
    transport.enqueue({ output: null, stopReason: 'refusal', refusalCategory: 'cyber' });
    await router.invoke(baseCall).catch(() => undefined);
    expect(errorLog.entries[0]!.kind).toBe('refusal');
  });

  it('no anota nada cuando la salida es válida', async () => {
    const { transport, errorLog, router } = build();
    transport.enqueue({ output: { reglas: [{ id: 'rn-1' }] } });
    await router.invoke(baseCall);
    expect(errorLog.entries).toEqual([]);
  });
});

describe('JsonlAgentErrorLog', () => {
  it('agrega una línea JSON por error, con el contexto de quien registra', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'errores-'));
    const path = join(dir, 'sub', 'errores.jsonl');
    const log = new JsonlAgentErrorLog(path, { provider: 'foundry-agents' });

    await log.record(entry({ kind: 'schema' }));
    await log.record(entry({ kind: 'truncated' }));

    const lineas = (await readFile(path, 'utf8')).trim().split('\n');
    expect(lineas).toHaveLength(2);
    expect(JSON.parse(lineas[1]!)).toMatchObject({
      kind: 'truncated',
      context: { provider: 'foundry-agents' },
    });
  });

  it('no lanza si no puede escribir', async () => {
    const log = new JsonlAgentErrorLog('/dev/null/no-existe/errores.jsonl');
    await expect(log.record(entry({}))).resolves.toBeUndefined();
  });

  it('solo se crea con IDEALIZE_AGENT_ERROR_LOG', () => {
    expect(createAgentErrorLog({})).toBeUndefined();
    expect(createAgentErrorLog({ IDEALIZE_AGENT_ERROR_LOG: '/tmp/e.jsonl' })).toBeInstanceOf(
      JsonlAgentErrorLog,
    );
  });
});

describe('summarizeAgentErrors', () => {
  it('agrupa por agente, campo sin índices y mensaje, los más frecuentes primero', () => {
    const kebab = (path: string, received: string) => ({
      path,
      message: 'Debe ser kebab-case',
      received,
    });
    const patrones = summarizeAgentErrors([
      entry({ issues: [kebab('businessRules.2.id', '"RN_3"'), kebab('edgeCases.5.id', '"CB-6"')] }),
      entry({ issues: [kebab('businessRules.7.id', '"RN_8"')] }),
      entry({ agentId: 'A6_DOCWRITER', kind: 'truncated', stopReason: 'max_tokens' }),
    ]);

    expect(patrones[0]).toEqual({
      count: 2,
      agentId: 'A1_DISCOVERY',
      kind: 'schema',
      path: 'businessRules[].id',
      message: 'Debe ser kebab-case',
      examples: ['"RN_3"', '"RN_8"'],
    });
    expect(patrones.map((p) => p.path)).toEqual(['businessRules[].id', 'edgeCases[].id', '(raíz)']);
    expect(patrones[2]).toMatchObject({ agentId: 'A6_DOCWRITER', message: 'max_tokens' });
  });
});

describe('AnthropicTransport', () => {
  it('solo lee el JSON: la validación contra el schema queda en el router', async () => {
    const bodies: Record<string, unknown>[] = [];
    const client = {
      messages: {
        stream: (body: Record<string, unknown>) => {
          bodies.push(body);
          return {
            finalMessage: async () => ({
              parsed_output: null,
              usage: { input_tokens: 1, output_tokens: 1 },
              stop_reason: 'end_turn',
              stop_details: null,
              model: 'claude-sonnet-5-5',
            }),
          };
        },
      },
    } as unknown as MessagesStreamClient;

    await new AnthropicTransport(client).send({
      model: 'claude-sonnet-5-5',
      maxTokens: 100,
      effort: 'low',
      system: [],
      ...baseCall,
    });

    const format = (bodies[0]!['output_config'] as { format: { parse: (c: string) => unknown } })
      .format;
    // Una salida fuera de contrato no hace lanzar al SDK: llega tal cual.
    expect(format.parse('{"reglas":[{"id":"RN_1"}]}')).toEqual({ reglas: [{ id: 'RN_1' }] });
    expect(format.parse('no es json')).toBeNull();
  });
});
