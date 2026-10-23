import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { z } from 'zod';
import type { AgentId, ModelId } from '@idealize/schemas';

/**
 * Qué salió mal con la salida de un agente:
 * - `schema`: JSON válido que no cumple el contrato (un id fuera de kebab-case).
 * - `unparseable`: la respuesta no trae JSON.
 * - `truncated`: se cortó por el tope de tokens.
 * - `refusal`: el modelo se negó.
 */
export type AgentErrorKind = 'schema' | 'unparseable' | 'truncated' | 'refusal';

export interface AgentErrorIssue {
  /** Ruta del campo, p. ej. `businessRules.2.id`. */
  path: string;
  message: string;
  /** Lo que puso el modelo en ese campo, en JSON y recortado. */
  received: string | null;
}

/**
 * Una entrada del registro de errores de los agentes. Es lo que se mira para
 * aprender: qué campos falla cada agente y con qué valores, para ajustar el
 * prompt o el contrato antes de que el error llegue a una corrida.
 */
export interface AgentErrorEntry {
  at: string;
  runId: string;
  agentId: AgentId;
  model: ModelId;
  attempt: number;
  kind: AgentErrorKind;
  stopReason: string | null;
  issues: AgentErrorIssue[];
  /** Datos fijos de quien registra, p. ej. el proveedor (`foundry-agents`). */
  context: Record<string, string>;
}

export interface AgentErrorLog {
  /** Nunca lanza: un registro que falla no puede tumbar la corrida. */
  record(entry: AgentErrorEntry): Promise<void>;
}

const MAX_RECEIVED = 200;

/** Valor en una ruta de issues de Zod, o `undefined` si la ruta no existe. */
export function valueAtPath(value: unknown, path: readonly PropertyKey[]): unknown {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

/** El valor recibido en JSON, recortado para que una entrada no pese kilobytes. */
export function describeReceived(value: unknown): string | null {
  if (value === undefined) return null;
  const json = JSON.stringify(value);
  return json.length > MAX_RECEIVED ? `${json.slice(0, MAX_RECEIVED)}…` : json;
}

/** Issues de Zod con el valor que el modelo puso en cada campo. */
export function describeIssues(
  issues: readonly z.core.$ZodIssue[],
  output: unknown,
): AgentErrorIssue[] {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(raíz)',
    message: issue.message,
    received: describeReceived(valueAtPath(output, issue.path)),
  }));
}

/** Registro en un archivo JSONL: una línea por error, fácil de agrupar y versionar. */
export class JsonlAgentErrorLog implements AgentErrorLog {
  constructor(
    readonly path: string,
    private readonly context: Record<string, string> = {},
  ) {}

  async record(entry: AgentErrorEntry): Promise<void> {
    try {
      await mkdir(dirname(this.path), { recursive: true });
      const line = JSON.stringify({ ...entry, context: { ...this.context, ...entry.context } });
      await appendFile(this.path, `${line}\n`);
    } catch (error) {
      console.warn(`No se pudo escribir el registro de errores en ${this.path}:`, error);
    }
  }
}

/** Registro en memoria, para tests. */
export class MemoryAgentErrorLog implements AgentErrorLog {
  readonly entries: AgentErrorEntry[] = [];

  async record(entry: AgentErrorEntry): Promise<void> {
    this.entries.push(entry);
  }
}

/** Registro según `IDEALIZE_AGENT_ERROR_LOG`, o ninguno si no está definida. */
export function createAgentErrorLog(
  env: Record<string, string | undefined> = process.env,
  context: Record<string, string> = {},
): AgentErrorLog | undefined {
  const path = env['IDEALIZE_AGENT_ERROR_LOG'];
  return path ? new JsonlAgentErrorLog(path, context) : undefined;
}

export interface AgentErrorPattern {
  count: number;
  agentId: AgentId;
  kind: AgentErrorKind;
  /** Ruta sin índices, p. ej. `businessRules[].id`. */
  path: string;
  message: string;
  /** Hasta tres valores distintos que puso el modelo. */
  examples: string[];
}

/**
 * Agrupa el registro en patrones: el mismo agente fallando el mismo campo con
 * el mismo mensaje es un solo patrón, sin importar el índice del arreglo. Los
 * más frecuentes primero, que son los que conviene atacar en el prompt.
 */
export function summarizeAgentErrors(entries: readonly AgentErrorEntry[]): AgentErrorPattern[] {
  const patterns = new Map<string, AgentErrorPattern>();

  for (const entry of entries) {
    const issues: AgentErrorIssue[] =
      entry.issues.length > 0
        ? entry.issues
        : [{ path: '(raíz)', message: entry.stopReason ?? entry.kind, received: null }];

    for (const issue of issues) {
      const path = issue.path.replace(/\.\d+(?=\.|$)/g, '[]');
      const key = [entry.agentId, entry.kind, path, issue.message].join('\u0000');
      const pattern = patterns.get(key) ?? {
        count: 0,
        agentId: entry.agentId,
        kind: entry.kind,
        path,
        message: issue.message,
        examples: [],
      };
      pattern.count += 1;
      if (
        issue.received !== null &&
        pattern.examples.length < 3 &&
        !pattern.examples.includes(issue.received)
      ) {
        pattern.examples.push(issue.received);
      }
      patterns.set(key, pattern);
    }
  }

  return [...patterns.values()].sort((a, b) => b.count - a.count);
}
