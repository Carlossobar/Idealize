import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
import type { LlmRequest, LlmResponse, LlmTransport } from '@idealize/llm';
import { SPECIALISTS } from '../registry.js';
import { V1_PREFIX } from '../prompts/v1-consistency.js';
import { V2_PREFIX } from '../prompts/v2-blocking.js';
import { C1_PREFIX } from '../copilot/prompt.js';
import { C2_PREFIX, S1_PREFIX } from '../sources/prompt.js';
import { demoSourceBrief, demoTitleReply } from '../sources/demo.js';
import { demoCopilotReply } from '../copilot/demo.js';

/**
 * Transporte de demostración: responde con el golden set en vez de llamar a
 * un modelo.
 *
 * Existe para que el MVP corra en local sin llave de API ni gasto. Reconoce al
 * agente por su prefijo estable —igual que el doble de los tests— y al caso
 * por el texto del mensaje: la idea, si es A1, o el problema aprobado, si es
 * una etapa posterior. Una idea que no está en el golden set recibe el primer
 * caso: el flujo funciona igual, pero el contenido no corresponde a la idea, y
 * la interfaz lo advierte mostrando que está en modo demo.
 */
export interface DemoCase {
  id: string;
  title: string;
  rawIdea: string;
  /** Enunciado del problema de su salida de A1; identifica el caso en A2 y después. */
  problemStatement: string;
}

const GOLDEN_DIR = fileURLToPath(new URL('../../test/golden/', import.meta.url));

const CARPETA = {
  A1_DISCOVERY: 'a1',
  A2_DATAMODEL: 'a2',
  A3_APIDESIGNER: 'a3',
  A4_UXDESIGNER: 'a4',
  A5_ARCHITECT: 'a5',
  A6_DOCWRITER: 'a6',
  A7_UNITTESTS: 'a7',
} as const;

const leer = (ruta: string): unknown => JSON.parse(readFileSync(ruta, 'utf8'));

/** Casos del golden set con entrada y salida de A1, en orden: el primero es el de respaldo. */
export function loadDemoCases(directorio = GOLDEN_DIR): DemoCase[] {
  const a1 = `${directorio}/a1`;
  const ids = readdirSync(a1)
    .filter((archivo) => archivo.endsWith('.input.json'))
    .map((archivo) => archivo.replace('.input.json', ''))
    // rotacion-soporte primero: tiene snapshot en todas las etapas.
    .sort((a, b) =>
      a === 'rotacion-soporte' ? -1 : b === 'rotacion-soporte' ? 1 : a.localeCompare(b),
    );

  return ids.map((id) => {
    const entrada = leer(`${a1}/${id}.input.json`) as { title: string; rawIdea: string };
    const salida = leer(`${a1}/${id}.output.json`) as { problem: { statement: string } };
    return {
      id,
      title: entrada.title,
      rawIdea: entrada.rawIdea,
      problemStatement: salida.problem.statement,
    };
  });
}

const APRUEBA = { passed: true, findings: [], openQuestions: [] };

export class DemoTransport implements LlmTransport {
  private readonly casos: DemoCase[];
  private readonly porPrefijo: Map<string, string>;

  constructor(private readonly options: { delayMs?: number; directorio?: string } = {}) {
    this.casos = loadDemoCases(options.directorio ?? GOLDEN_DIR);
    this.porPrefijo = new Map<string, string>(
      Object.entries(CARPETA).map(([agentId, carpeta]) => [
        SPECIALISTS[agentId as keyof typeof CARPETA].stablePrefix,
        carpeta,
      ]),
    );
  }

  get cases(): readonly DemoCase[] {
    return this.casos;
  }

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    // Una pausa corta deja ver en la interfaz que la corrida está trabajando.
    if (this.options.delayMs) await new Promise((r) => setTimeout(r, this.options.delayMs));

    const prefijo = request.system[0]?.text ?? '';
    const texto = request.userContent;
    return this.respuesta(request.model, this.salidaPara(prefijo, texto)) as LlmResponse<
      z.infer<TSchema>
    >;
  }

  private salidaPara(prefijo: string, texto: string): unknown {
    if (prefijo === V1_PREFIX || prefijo === V2_PREFIX) return APRUEBA;
    if (prefijo === C1_PREFIX) return demoCopilotReply(texto);
    if (prefijo === C2_PREFIX) return demoTitleReply(texto);
    if (prefijo === S1_PREFIX) return demoSourceBrief(texto);

    const carpeta = this.porPrefijo.get(prefijo);
    if (carpeta === undefined) throw new Error('Modo demo: agente no reconocido.');

    const caso =
      this.casos.find((c) => texto.includes(c.rawIdea) || texto.includes(c.problemStatement)) ??
      this.casos[0]!;
    const propia = `${this.options.directorio ?? GOLDEN_DIR}/${carpeta}/${caso.id}.output.json`;
    // De A3 en adelante solo el primer caso tiene snapshot.
    const respaldo = `${this.options.directorio ?? GOLDEN_DIR}/${carpeta}/${this.casos[0]!.id}.output.json`;
    return leer(existsSync(propia) ? propia : respaldo);
  }

  private respuesta(model: string, salida: unknown): LlmResponse<unknown> {
    return {
      parsedOutput: salida,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
      stopReason: 'end_turn',
      refusalCategory: null,
      model,
    };
  }
}
