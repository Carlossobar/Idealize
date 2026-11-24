import { z } from 'zod';
import { NonEmptyText } from './common.js';

/**
 * Sistema visual de un proyecto: lo que A4 decide para que cada producto se
 * vea propio y no como una plantilla. Parte de los tokens que el brief sacó de
 * las fuentes de inspiración y completa lo que falte.
 */

/**
 * Color hexadecimal de seis dígitos, en minúsculas: `#0e7490`. Sin
 * `transform`, porque el esquema también se envía al modelo como JSON Schema.
 */
export const HexColor = z
  .string()
  .regex(
    /^#[0-9a-f]{6}$/,
    'Debe ser un color hexadecimal de seis dígitos en minúsculas, p. ej. #0e7490',
  );

/**
 * Tipografías permitidas: de Google Fonts, para que la app siempre las pueda
 * cargar. Si una fuente de inspiración usa otra, A4 elige la más parecida.
 */
export const FONT_FAMILIES = [
  'Inter',
  'Roboto',
  'Open Sans',
  'Lato',
  'Noto Sans',
  'Source Sans 3',
  'IBM Plex Sans',
  'DM Sans',
  'Manrope',
  'Work Sans',
  'Nunito',
  'Rubik',
  'Figtree',
  'Plus Jakarta Sans',
  'Outfit',
  'Karla',
  'Barlow',
  'Archivo',
  'Montserrat',
  'Poppins',
  'Raleway',
  'Space Grotesk',
  'Sora',
  'Fraunces',
  'Playfair Display',
  'Merriweather',
  'Lora',
  'Libre Baskerville',
  'PT Serif',
  'Bitter',
] as const;
export const FontFamily = z.enum(FONT_FAMILIES);

/** Tipografías monoespaciadas, para códigos, cifras e identificadores. */
export const MONO_FAMILIES = [
  'IBM Plex Mono',
  'JetBrains Mono',
  'DM Mono',
  'Space Mono',
  'Roboto Mono',
  'Source Code Pro',
] as const;
export const MonoFamily = z.enum(MONO_FAMILIES);

export const Shape = z.enum(['recta', 'suave', 'redonda']);

/** Cómo se organiza la aplicación: dónde vive su menú principal. */
export const AppShell = z.enum(['barra-lateral', 'barra-superior', 'pestanas-inferiores']);
/** Cómo se separan las superficies: con bordes, con sombras o planas sobre el fondo. */
export const SurfaceStyle = z.enum(['bordes', 'sombras', 'plano']);
/** Textura del fondo de la aplicación. */
export const Backdrop = z.enum(['liso', 'cuadricula', 'puntos']);
export const PrimaryDevice = z.enum(['escritorio', 'celular']);
export const Density = z.enum(['compacta', 'comoda']);

/** Números de fuente `[n]` del brief que respaldan algo. */
const Citas = z.array(z.number().int().min(1)).max(6);

/**
 * Tokens que el brief de fuentes (S1) encontró en las fuentes de inspiración:
 * colores, tipografías, forma y densidad, cada uno con la fuente de donde
 * salió. Son materia prima para A4, no una decisión.
 */
export const VisualTokens = z.object({
  colors: z
    .array(
      z.object({
        hex: HexColor,
        /** Para qué parece usarse en la fuente. */
        role: z.enum(['primario', 'acento', 'fondo', 'superficie', 'texto', 'otro']),
        sources: Citas.min(1),
      }),
    )
    .max(16)
    .default([]),
  fonts: z
    .array(
      z.object({
        /** Tal como aparece en la fuente; puede no estar en la lista permitida. */
        family: NonEmptyText.max(80),
        use: z.enum(['titulos', 'texto', 'cualquiera']),
        sources: Citas.min(1),
      }),
    )
    .max(8)
    .default([]),
  shape: z
    .object({ value: Shape, sources: Citas.min(1) })
    .nullable()
    .default(null),
  density: z
    .object({ value: Density, sources: Citas.min(1) })
    .nullable()
    .default(null),
});

/** Un color de la paleta y la fuente de inspiración de donde se tomó, si viene de una. */
export const PaletteColor = z.object({
  hex: HexColor,
  /** Número de fuente `[n]`; `null` si lo propuso A4 para completar la paleta. */
  fromSource: z.number().int().min(1).nullable().default(null),
});

export const VisualSystem = z.object({
  /** Nombre corto de la aplicación, como aparece en su encabezado. */
  appName: NonEmptyText.max(40),
  /**
   * La idea que guía el diseño, en una frase, desde el rubro y sus usuarios:
   * "una bitácora técnica de laboratorio", "la libreta del garzón". Todo lo
   * demás (paleta, tipografías, forma, textura) se desprende de ella.
   */
  concept: z.string().trim().max(200).default(''),
  /** Dónde vive el menú principal. */
  appShell: AppShell.default('barra-superior'),
  /** El dispositivo en que más se usará: el prototipo se muestra primero en él. */
  primaryDevice: PrimaryDevice.default('escritorio'),
  surface: SurfaceStyle.default('bordes'),
  backdrop: Backdrop.default('liso'),
  palette: z.object({
    primary: PaletteColor,
    accent: PaletteColor,
    background: PaletteColor,
    surface: PaletteColor,
    text: PaletteColor,
    muted: PaletteColor,
    success: PaletteColor,
    error: PaletteColor,
  }),
  headingFont: FontFamily,
  bodyFont: FontFamily,
  /** Para códigos, cifras e identificadores. `null` si el producto no los muestra. */
  dataFont: MonoFamily.nullable().default(null),
  shape: Shape,
  density: Density,
  /** Cómo habla la interfaz, en pocas palabras: "directo y operativo". */
  tone: NonEmptyText.max(80),
  /** Qué se tomó de cada fuente de inspiración. Vacío si no hubo fuentes. */
  inspiration: z
    .array(
      z.object({
        source: z.number().int().min(1),
        taken: z.array(NonEmptyText.max(160)).min(1).max(4),
      }),
    )
    .max(6)
    .default([]),
  /** Por qué se ve así: cada razón desde los usuarios, el uso o una fuente. */
  rationale: z
    .array(z.object({ text: NonEmptyText.max(240), sources: Citas.default([]) }))
    .min(1)
    .max(6),
});

export type HexColor = z.infer<typeof HexColor>;
export type FontFamily = z.infer<typeof FontFamily>;
export type MonoFamily = z.infer<typeof MonoFamily>;
export type VisualTokens = z.infer<typeof VisualTokens>;
export type VisualSystem = z.infer<typeof VisualSystem>;
export type PaletteKey = keyof VisualSystem['palette'];

/**
 * Valores concretos que se desprenden de la forma y la densidad. Son los que
 * pinta el prototipo de la etapa de frontend y los que entrega `design.md`:
 * una sola fuente, para que lo que se aprobó sea lo que se implementa.
 */
export const SHAPE_RADIUS = { recta: '4px', suave: '8px', redonda: '16px' } as const;
export const DENSITY_SPACING = {
  compacta: { gap: '8px', padding: '7px 10px' },
  comoda: { gap: '14px', padding: '11px 14px' },
} as const;

/** Nombre de cada color de la paleta y para qué se usa. */
export const PALETTE_ROLES: Record<PaletteKey, { name: string; use: string }> = {
  primary: { name: 'Primario', use: 'Acción principal, enlaces y estado activo' },
  accent: { name: 'Acento', use: 'Destacados y elementos secundarios con color' },
  background: { name: 'Fondo', use: 'Fondo de la aplicación' },
  surface: { name: 'Superficie', use: 'Tarjetas, paneles, tablas y formularios' },
  text: { name: 'Texto', use: 'Texto principal' },
  muted: { name: 'Secundario', use: 'Texto de apoyo, etiquetas y bordes' },
  success: { name: 'Éxito', use: 'Confirmaciones y estados positivos' },
  error: { name: 'Error', use: 'Errores, validaciones y acciones destructivas' },
};

/** Contraste WCAG 2.x entre dos colores hexadecimales: de 1 a 21. */
export function contrastRatio(a: string, b: string): number {
  const luminancia = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    const canales = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * canales[0]! + 0.7152 * canales[1]! + 0.0722 * canales[2]!;
  };
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro! + 0.05) / (oscuro! + 0.05);
}

/** Mínimo AA para texto normal. */
export const AA_MIN = 4.5;

/**
 * Pares que tienen que leerse bien en cualquier pantalla. Lo calcula el código,
 * no el modelo: A4 propone y esto lo comprueba.
 */
export function contrastChecks(
  system: VisualSystem,
): { pair: string; ratio: number; ok: boolean }[] {
  const p = system.palette;
  const pares: [string, string, string][] = [
    ['Texto sobre fondo', p.text.hex, p.background.hex],
    ['Texto sobre superficie', p.text.hex, p.surface.hex],
    ['Texto secundario sobre superficie', p.muted.hex, p.surface.hex],
    ['Botón primario (texto blanco)', '#ffffff', p.primary.hex],
    ['Error sobre superficie', p.error.hex, p.surface.hex],
  ];
  return pares.map(([pair, a, b]) => {
    const ratio = contrastRatio(a, b);
    return { pair, ratio, ok: ratio >= AA_MIN };
  });
}
