import {
  ProjectTitleReply,
  SourceBriefContent,
  SourceBriefInput,
  cleanTitle,
  titleFromIdea,
  type SourceInsight,
  type VisualTokens,
} from '@idealize/schemas';
import type { LlmRouter } from '@idealize/llm';
import { C2_PREFIX, S1_PREFIX } from './prompt.js';

/** Texto por fuente que entra al brief: unos 7.500 tokens cada una. */
export const MAX_SOURCE_CHARS = 30_000;
/** Tope total, para que el costo no dependa de cuántas fuentes se suban. */
export const MAX_SOURCES_CHARS = 120_000;

export const TITLE_HEADING = '## Idea del proyecto';
export const SOURCE_HEADING = (n: number) => `### Fuente [${n}]`;

/** Mensaje de usuario de S1: la idea y cada fuente numerada, hasta los topes. */
export function renderSourcesContent(raw: SourceBriefInput): string {
  const input = SourceBriefInput.parse(raw);
  const partes = [
    `# Proyecto: ${input.project.title}`,
    '',
    TITLE_HEADING,
    '',
    input.project.rawIdea,
    '',
    '## Fuentes',
    '',
  ];
  let restante = MAX_SOURCES_CHARS;
  for (const fuente of input.sources) {
    const cabecera = [
      SOURCE_HEADING(fuente.n),
      '',
      `- Tipo: ${fuente.kind === 'link' ? 'enlace' : 'documento'}`,
      `- Nombre: ${fuente.name}`,
      ...(fuente.url ? [`- URL: ${fuente.url}`] : []),
      '',
    ];
    if (restante <= 0) {
      partes.push(...cabecera, '[No se incluyó el texto: se alcanzó el máximo total.]', '');
      continue;
    }
    const texto = fuente.text.slice(0, Math.min(MAX_SOURCE_CHARS, restante));
    restante -= texto.length;
    const omitido = fuente.text.length - texto.length;
    partes.push(
      ...cabecera,
      '```text',
      texto,
      '```',
      ...(omitido > 0 ? [`[Fuente truncada: se omitieron ${omitido} caracteres.]`] : []),
      '',
    );
  }
  partes.push('Escribe el brief de fuentes como objeto JSON. Cada idea cita sus fuentes por número.');
  return partes.join('\n');
}

/**
 * Quita las citas a fuentes que no existen y las ideas que se quedan sin
 * ninguna: el brief solo puede citar lo que el equipo cargó.
 */
export function keepValidCitations(
  /** Un brief guardado antes de los tokens visuales no los trae. */
  brief: Omit<SourceBriefContent, 'visualTokens'> & { visualTokens?: VisualTokens },
  numeros: readonly number[],
): SourceBriefContent {
  const validos = new Set(numeros);
  const limpiar = (ideas: SourceInsight[]) =>
    ideas
      .map((idea) => ({ ...idea, sources: [...new Set(idea.sources.filter((n) => validos.has(n)))] }))
      .filter((idea) => idea.sources.length > 0);
  const citas = (fuentes: number[]) => [...new Set(fuentes.filter((n) => validos.has(n)))];
  const conCitas = <T extends { sources: number[] }>(xs: T[]) =>
    xs.map((x) => ({ ...x, sources: citas(x.sources) })).filter((x) => x.sources.length > 0);
  const uno = <T extends { sources: number[] }>(x: T | null) => {
    if (x === null) return null;
    const fuentes = citas(x.sources);
    return fuentes.length > 0 ? { ...x, sources: fuentes } : null;
  };
  const crudos: VisualTokens = brief.visualTokens ?? { colors: [], fonts: [], shape: null, density: null };
  const tokens: VisualTokens = {
    colors: conCitas(crudos.colors),
    fonts: conCitas(crudos.fonts),
    shape: uno(crudos.shape),
    density: uno(crudos.density),
  };
  return {
    summary: brief.summary,
    definition: limpiar(brief.definition),
    architecture: limpiar(brief.architecture),
    visualStyle: limpiar(brief.visualStyle),
    visualTokens: tokens,
    tensions: limpiar(brief.tensions),
  };
}

/** Escribe el brief de fuentes (S1). */
export async function writeSourceBrief(
  router: LlmRouter,
  input: SourceBriefInput,
): Promise<SourceBriefContent> {
  const { data } = await router.invoke({
    agentId: 'S1_SOURCES',
    stablePrefix: S1_PREFIX,
    userContent: renderSourcesContent(input),
    outputSchema: SourceBriefContent,
  });
  return keepValidCitations(
    data,
    input.sources.map((s) => s.n),
  );
}

/** Propone el título del proyecto (C2). */
export async function suggestTitle(router: LlmRouter, rawIdea: string): Promise<string> {
  const { data } = await router.invoke({
    agentId: 'C2_TITLER',
    stablePrefix: C2_PREFIX,
    userContent: `${TITLE_HEADING}\n\n${rawIdea}`,
    outputSchema: ProjectTitleReply,
  });
  return cleanTitle(data.title) || titleFromIdea(rawIdea);
}

/** Lo que la API necesita para titular un proyecto y escribir el brief. */
export interface SourceAssistants {
  suggestTitle(rawIdea: string): Promise<string>;
  writeBrief(input: SourceBriefInput): Promise<SourceBriefContent>;
}
