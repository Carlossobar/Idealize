import {
  DENSITY_SPACING,
  PALETTE_ROLES,
  SHAPE_RADIUS,
  contrastChecks,
  type ApiSpec,
  type DataModel,
  type PaletteKey,
  type Screen,
  type UxSpec,
  type VisualSystem,
  type WireframeBlock,
} from '@idealize/schemas';
import { id, ids, lista, tabla } from './a6-templates.js';

/**
 * Plantilla de `design.md`: todo lo que se evaluó y aprobó en la etapa de
 * frontend —el sistema visual con sus tokens, cada pantalla con su contenido
 * y el mapa de navegación— para que la IA que implemente lo reproduzca tal
 * cual. Como los otros documentos, vuelca la sección aprobada sin pasar por
 * un modelo: no cuesta tokens y no reescribe nada.
 */

const SECCION_VISUAL_AUSENTE =
  '_La propuesta de frontend aprobada es anterior al sistema visual: no tiene tokens. Usa una paleta neutra con contraste AA y documenta lo que elijas._';

const ESTRUCTURA = {
  'barra-lateral': 'Menú principal en una barra lateral',
  'barra-superior': 'Menú principal en una barra superior',
  'pestanas-inferiores': 'Menú principal en pestañas abajo (patrón móvil)',
} as const;

const SUPERFICIE = {
  bordes: 'Las superficies se separan con bordes de 1px en el color secundario',
  sombras: 'Las superficies se separan con sombras suaves, sin bordes',
  plano: 'Superficies planas sobre el fondo, sin bordes ni sombras',
} as const;

const FONDO = {
  liso: 'Fondo liso',
  cuadricula: 'Fondo con una cuadrícula tenue',
  puntos: 'Fondo con una trama de puntos tenue',
} as const;

const PATRON: Record<NonNullable<Screen['pattern']>, string> = {
  catalogo: 'Catálogo de fichas',
  tablero: 'Tablero con indicadores',
  'lista-detalle': 'Lista con su detalle',
  tabla: 'Tabla',
  formulario: 'Formulario',
  ficha: 'Ficha de un elemento',
  calendario: 'Calendario',
  inicio: 'Inicio',
};

const TONO = { exito: 'éxito', aviso: 'aviso', error: 'error', neutro: 'neutro' } as const;

const origen = (fromSource: number | null) =>
  fromSource === null ? 'Propuesto por el diseño' : `Fuente de inspiración [${fromSource}]`;

/** Nombre del token CSS de cada color de la paleta. */
const VARIABLE: Record<PaletteKey, string> = {
  primary: '--color-primary',
  accent: '--color-accent',
  background: '--color-background',
  surface: '--color-surface',
  text: '--color-text',
  muted: '--color-muted',
  success: '--color-success',
  error: '--color-error',
};

const familia = (nombre: string, respaldo: string) => `'${nombre}', ${respaldo}`;

function concepto(sv: VisualSystem | null, uxSpec: UxSpec): string {
  const entrada = uxSpec.screens.find((p) => p.id === uxSpec.entryScreenId);
  return [
    '## 1. Concepto',
    '',
    sv
      ? [
          `**${sv.appName}.** ${sv.concept || 'Sin concepto declarado.'}`,
          '',
          `- **Tono de la interfaz:** ${sv.tone}`,
          `- **Dispositivo principal:** ${sv.primaryDevice} (se diseña primero para él)`,
          `- **Estructura:** ${ESTRUCTURA[sv.appShell]}`,
          `- **Pantalla de entrada:** ${entrada ? `${entrada.name} (${id(entrada.route)})` : id(uxSpec.entryScreenId)}`,
        ].join('\n')
      : SECCION_VISUAL_AUSENTE,
  ].join('\n');
}

function tokens(sv: VisualSystem | null): string {
  if (!sv) return ['## 2. Tokens de diseño', '', SECCION_VISUAL_AUSENTE].join('\n');
  const claves = Object.keys(PALETTE_ROLES) as PaletteKey[];
  const espaciado = DENSITY_SPACING[sv.density];

  const css = [
    ':root {',
    ...claves.map((clave) => `  ${VARIABLE[clave]}: ${sv.palette[clave].hex};`),
    `  --font-heading: ${familia(sv.headingFont, 'system-ui, sans-serif')};`,
    `  --font-body: ${familia(sv.bodyFont, 'system-ui, sans-serif')};`,
    ...(sv.dataFont ? [`  --font-data: ${familia(sv.dataFont, 'ui-monospace, monospace')};`] : []),
    `  --radius: ${SHAPE_RADIUS[sv.shape]};`,
    `  --space-gap: ${espaciado.gap};`,
    `  --space-control: ${espaciado.padding};`,
    '}',
  ].join('\n');

  const json = {
    color: Object.fromEntries(claves.map((clave) => [clave, sv.palette[clave].hex])),
    font: {
      heading: sv.headingFont,
      body: sv.bodyFont,
      ...(sv.dataFont ? { data: sv.dataFont } : {}),
    },
    radius: SHAPE_RADIUS[sv.shape],
    space: { gap: espaciado.gap, control: espaciado.padding },
  };

  const fuentes = [sv.headingFont, sv.bodyFont, ...(sv.dataFont ? [sv.dataFont] : [])];
  const googleFonts = `https://fonts.googleapis.com/css2?${[...new Set(fuentes)]
    .map((f) => `family=${f.replace(/ /g, '+')}:wght@400;600;700`)
    .join('&')}&display=swap`;

  return [
    '## 2. Tokens de diseño',
    '',
    'Son los valores con los que se pintó el prototipo aprobado. Úsalos tal cual: cada color, tipografía y medida de la interfaz sale de esta lista.',
    '',
    '### Color',
    '',
    tabla(
      ['Token', 'Valor', 'Uso', 'Origen'],
      claves.map((clave) => [
        id(VARIABLE[clave]),
        id(sv.palette[clave].hex),
        `${PALETTE_ROLES[clave].name}: ${PALETTE_ROLES[clave].use}`,
        origen(sv.palette[clave].fromSource),
      ]),
    ),
    '',
    '### Tipografía',
    '',
    tabla(
      ['Token', 'Familia', 'Uso'],
      [
        [id('--font-heading'), sv.headingFont, 'Títulos y encabezados'],
        [id('--font-body'), sv.bodyFont, 'Texto, controles y tablas'],
        ...(sv.dataFont
          ? [[id('--font-data'), sv.dataFont, 'Códigos, cifras e identificadores']]
          : []),
      ],
    ),
    '',
    `Todas son de Google Fonts, en pesos 400, 600 y 700: ${googleFonts}`,
    '',
    '### Forma, espaciado y superficies',
    '',
    tabla(
      ['Token', 'Valor', 'De dónde sale'],
      [
        [id('--radius'), id(SHAPE_RADIUS[sv.shape]), `Forma ${sv.shape}`],
        [
          id('--space-gap'),
          id(espaciado.gap),
          `Densidad ${sv.density}: separación entre elementos`,
        ],
        [
          id('--space-control'),
          id(espaciado.padding),
          `Densidad ${sv.density}: relleno de botones, campos y celdas`,
        ],
      ],
    ),
    '',
    lista([SUPERFICIE[sv.surface], FONDO[sv.backdrop]]),
    '',
    '### En CSS',
    '',
    '```css',
    css,
    '```',
    '',
    '### En JSON',
    '',
    '```json',
    JSON.stringify(json, null, 2),
    '```',
  ].join('\n');
}

function accesibilidad(sv: VisualSystem | null): string {
  if (!sv) return ['## 3. Contraste', '', SECCION_VISUAL_AUSENTE].join('\n');
  return [
    '## 3. Contraste',
    '',
    'Calculado con la fórmula WCAG 2.x sobre la paleta. El mínimo AA para texto normal es 4,5:1; un par que no lo cumple no se usa para texto.',
    '',
    tabla(
      ['Par', 'Contraste', 'AA'],
      contrastChecks(sv).map((c) => [
        c.pair,
        `${c.ratio.toFixed(2)}:1`,
        c.ok ? 'cumple' : '**no cumple**',
      ]),
    ),
  ].join('\n');
}

function razones(sv: VisualSystem | null): string {
  if (!sv) return ['## 4. Por qué se ve así', '', SECCION_VISUAL_AUSENTE].join('\n');
  return [
    '## 4. Por qué se ve así',
    '',
    lista(
      sv.rationale.map(
        (r) =>
          `${r.text}${r.sources.length > 0 ? ` ${r.sources.map((n) => `[${n}]`).join('')}` : ''}`,
      ),
    ),
    '',
    '### Qué se tomó de cada fuente de inspiración',
    '',
    lista(
      sv.inspiration.map((f) => `Fuente [${f.source}]: ${f.taken.join('; ')}`),
      '_No hubo fuentes de inspiración: el sistema visual se decidió desde el producto._',
    ),
  ].join('\n');
}

function visibilidad(uxSpec: UxSpec): string {
  const roles = [...new Set(uxSpec.screens.flatMap((p) => p.visibleToRoles))].sort();
  return [
    '## 5. Pantallas por rol',
    '',
    'La interfaz solo muestra a cada rol sus pantallas, pero el backend valida el mismo permiso: ocultar no es autorizar.',
    '',
    tabla(
      ['Pantalla', ...roles.map(id)],
      uxSpec.screens.map((p) => [
        `${p.name} (${id(p.route)})`,
        ...roles.map((rol) => (p.visibleToRoles.includes(rol) ? 'sí' : '—')),
      ]),
    ),
  ].join('\n');
}

/** Lo que se ve de un bloque, campo por campo; solo lo que trae. */
function contenidoDeBloque(b: WireframeBlock, pantallaDe: Map<string, Screen>): string[] {
  const partes: string[] = [];
  if (b.text) partes.push(`Texto: «${b.text}»`);
  if (b.variant) partes.push(`Variante: ${b.variant}`);
  if (b.fields.length > 0) {
    partes.push(
      `Campos: ${b.fields
        .map((f) => `${f.label} (${f.kind}${f.example ? `, ej. «${f.example}»` : ''})`)
        .join('; ')}`,
    );
  }
  if (b.columns.length > 0) partes.push(`Columnas: ${b.columns.join(' | ')}`);
  for (const fila of b.rows) partes.push(`Fila de ejemplo: ${fila.join(' | ')}`);
  if (b.items.length > 0) partes.push(`Elementos: ${b.items.join('; ')}`);
  if (b.metrics.length > 0) {
    partes.push(
      `Indicadores: ${b.metrics.map((m) => `${m.label} = ${m.value} (${TONO[m.tone]})`).join('; ')}`,
    );
  }
  for (const c of b.cards) {
    const detalle = [
      c.icon,
      c.subtitle,
      c.code ? `código ${c.code}` : null,
      c.badge ? `etiqueta «${c.badge.text}» (${TONO[c.badge.tone]})` : null,
    ].filter((x): x is string => x !== null && x !== '');
    partes.push(`Ficha: ${c.title}${detalle.length > 0 ? ` — ${detalle.join(', ')}` : ''}`);
  }
  if (b.navigatesTo) {
    const destino = pantallaDe.get(b.navigatesTo);
    partes.push(
      `Lleva a: ${destino ? `${destino.name} (${id(destino.route)})` : id(b.navigatesTo)}`,
    );
  }
  return partes;
}

/** Los bloques de una pantalla en su jerarquía, con todo su contenido. */
function bloques(p: Screen, pantallaDe: Map<string, Screen>): string {
  if (p.blocks.length === 0) return '_Sin bloques._';
  const porId = new Map(p.blocks.map((b) => [b.id, b]));
  const hijos = new Set(p.blocks.flatMap((b) => b.children));
  const lineas: string[] = [];
  const visitados = new Set<string>();

  const recorrer = (bloqueId: string, nivel: number) => {
    const b = porId.get(bloqueId);
    // Un ciclo o un hijo inexistente no puede colgar la plantilla.
    if (b === undefined || visitados.has(bloqueId)) return;
    visitados.add(bloqueId);
    const sangria = '  '.repeat(nivel);
    lineas.push(`${sangria}- **${b.label}** · ${b.kind} (${id(b.id)})`);
    for (const parte of contenidoDeBloque(b, pantallaDe)) lineas.push(`${sangria}  - ${parte}`);
    for (const hijo of b.children) recorrer(hijo, nivel + 1);
  };

  for (const b of p.blocks) if (!hijos.has(b.id)) recorrer(b.id, 0);
  for (const b of p.blocks) recorrer(b.id, 0);
  return lineas.join('\n');
}

function pantallas(uxSpec: UxSpec, apiSpec: ApiSpec, dataModel: DataModel): string {
  const pantallaDe = new Map(uxSpec.screens.map((p) => [p.id, p]));
  const endpoint = new Map(apiSpec.endpoints.map((e) => [e.id, `${e.method} ${e.path}`]));
  const tablaDe = new Map(dataModel.entities.map((e) => [e.id, e.tableName]));

  const fichas = uxSpec.screens.map((p) =>
    [
      `### ${p.name} — ${id(p.route)} (${id(p.id)})`,
      '',
      p.purpose,
      '',
      `- **Organización:** ${p.pattern ? PATRON[p.pattern] : 'sin patrón declarado'}`,
      `- **Visible para:** ${ids(p.visibleToRoles)}`,
      `- **Consume:** ${p.consumesEndpointIds.length === 0 ? '—' : p.consumesEndpointIds.map((e) => id(endpoint.get(e) ?? e)).join(', ')}`,
      `- **Muestra o edita:** ${ids(p.showsEntityIds.map((e) => tablaDe.get(e) ?? e))}`,
      '',
      '**Contenido**, de arriba hacia abajo, con los textos y datos de ejemplo aprobados:',
      '',
      bloques(p, pantallaDe),
    ].join('\n'),
  );

  return ['## 6. Pantallas', '', ...fichas].join('\n\n');
}

function navegacion(uxSpec: UxSpec): string {
  const pantallaDe = new Map(uxSpec.screens.map((p) => [p.id, p]));
  const nombre = (pantallaId: string) => pantallaDe.get(pantallaId)?.name ?? pantallaId;
  // Nodos con índice: un id con guiones se confunde con una arista de Mermaid.
  const nodo = new Map(uxSpec.screens.map((p, i) => [p.id, `p${i + 1}`]));
  const comillas = (texto: string) => texto.replace(/"/g, "'");

  const mermaid = [
    'flowchart LR',
    ...uxSpec.screens.map((p) => `  ${nodo.get(p.id)}["${comillas(p.name)}"]`),
    ...uxSpec.navigation
      .filter((a) => nodo.has(a.fromScreenId) && nodo.has(a.toScreenId))
      .map(
        (a) =>
          `  ${nodo.get(a.fromScreenId)} -->|"${comillas(a.trigger)}"| ${nodo.get(a.toScreenId)}`,
      ),
  ].join('\n');

  return [
    '## 7. Navegación',
    '',
    `La aplicación abre en ${nombre(uxSpec.entryScreenId)}.`,
    '',
    tabla(
      ['Desde', 'Hacia', 'Qué la provoca'],
      uxSpec.navigation.map((a) => [nombre(a.fromScreenId), nombre(a.toScreenId), a.trigger]),
    ),
    '',
    '```mermaid',
    mermaid,
    '```',
  ].join('\n');
}

export function designMarkdown(sections: {
  title: string;
  uxSpec: UxSpec;
  apiSpec: ApiSpec;
  dataModel: DataModel;
}): string {
  const { uxSpec } = sections;
  const sv = uxSpec.visualSystem;
  return [
    `# ${sections.title} — Diseño`,
    '',
    '> Complementa a `especificacion-producto.md`: es el diseño aprobado en la etapa de frontend. Los tokens, las pantallas y sus textos de ejemplo se implementan tal cual; los endpoints y tablas que se citan están definidos en la especificación.',
    '',
    concepto(sv, uxSpec),
    '',
    tokens(sv),
    '',
    accesibilidad(sv),
    '',
    razones(sv),
    '',
    visibilidad(uxSpec),
    '',
    pantallas(uxSpec, sections.apiSpec, sections.dataModel),
    '',
    navegacion(uxSpec),
    '',
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}
