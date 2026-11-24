import {
  FONT_FAMILIES,
  titleFromIdea,
  type ProjectTitleReply,
  type SourceBriefContent,
  type SourceInsight,
  type VisualTokens,
} from '@idealize/schemas';
import { TITLE_HEADING } from './sources.js';

/**
 * Respuestas de C2 y S1 en modo demo, sin modelo detrás. No entienden las
 * fuentes, pero leen lo que la API armó y devuelven algo cierto sobre ellas:
 * así el flujo de fuentes se prueba de punta a punta sin llave de API.
 */

export function demoTitleReply(content: string): ProjectTitleReply {
  const idea = content.split(TITLE_HEADING).at(-1)?.trim() ?? '';
  return { title: titleFromIdea(idea) || 'Proyecto sin título' };
}

const ARQUITECTURA =
  /\b(azure|aws|gcp|google cloud|nube|cloud|kubernetes|docker|postgres(?:ql)?|mysql|mongo(?:db)?|redis|sql server|base de datos|api|rest|graphql|sso|entra id|active directory|oauth|saml|integraci[oó]n|erp|sap|seguridad|cifrad|backup|latencia|escala|servidor|microservicio)/i;
const ESTILO =
  /\b(color(?:es)?|paleta|tipograf[ií]a|fuente tipogr|font|#[0-9a-f]{3,8}\b|minimalista|oscuro|modo oscuro|accesib|contraste|bot[oó]n|ícono|icono|logo|marca|branding|estilo visual|dise[nñ]o)/i;

/** Brief armado con reglas: cada oración va a la sección cuyas palabras clave nombra. */
export function demoSourceBrief(content: string): SourceBriefContent {
  const fuentes = [...content.matchAll(/### Fuente \[(\d+)\][\s\S]*?- Nombre: (.+)\n[\s\S]*?```text\n([\s\S]*?)```/g)].map(
    ([, n, nombre, texto]) => ({ n: Number(n), nombre: nombre!.trim(), texto: texto! }),
  );

  const definition: SourceInsight[] = [];
  const architecture: SourceInsight[] = [];
  const visualStyle: SourceInsight[] = [];

  for (const { n, texto } of fuentes) {
    const oraciones = texto
      .split(/(?<=[.!?])\s+|\n+/)
      .map((o) => o.replace(/\s+/g, ' ').trim())
      .filter((o) => o.length >= 25 && o.length <= 300);
    let enDefinicion = 0;
    for (const oracion of oraciones) {
      const idea = { text: oracion, sources: [n] };
      if (ESTILO.test(oracion) && visualStyle.length < 12) visualStyle.push(idea);
      else if (ARQUITECTURA.test(oracion) && architecture.length < 12) architecture.push(idea);
      else if (enDefinicion < 3 && definition.length < 12) {
        definition.push(idea);
        enDefinicion++;
      }
    }
  }

  // Tokens: los hexadecimales y las tipografías conocidas que nombra cada fuente.
  const visualTokens: VisualTokens = { colors: [], fonts: [], shape: null, density: null };
  for (const { n, texto } of fuentes) {
    for (const [hex] of texto.matchAll(/#[0-9a-f]{6}\b/gi)) {
      const valor = hex.toLowerCase();
      if (visualTokens.colors.length < 16 && !visualTokens.colors.some((c) => c.hex === valor))
        visualTokens.colors.push({ hex: valor, role: 'otro', sources: [n] });
    }
    for (const familia of FONT_FAMILIES) {
      if (visualTokens.fonts.length < 8 && texto.includes(familia) && !visualTokens.fonts.some((f) => f.family === familia))
        visualTokens.fonts.push({ family: familia, use: 'cualquiera', sources: [n] });
    }
  }

  const nombres = fuentes.map((f) => `[${f.n}] ${f.nombre}`).join(', ');
  return {
    summary: `Modo demo: este brief se arma con reglas, sin un modelo que lea las fuentes. Ordena oraciones de ${fuentes.length} fuente${fuentes.length === 1 ? '' : 's'} (${nombres || 'ninguna'}) según las palabras que nombran.`,
    definition,
    architecture,
    visualStyle,
    visualTokens,
    tensions: [],
  };
}
