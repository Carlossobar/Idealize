import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Lee una página para guardarla como fuente del proyecto: su título, su
 * descripción, el texto visible y pistas de estilo (colores y tipografías)
 * para el brief.
 *
 * Es la API la que sale a internet con una URL que escribió una persona, así
 * que se cuida de no servir de puente hacia la red interna (SSRF): solo http
 * y https, puertos estándar, nada que resuelva a una IP privada, de loopback
 * o de enlace local, y cada redirección se vuelve a revisar. Queda una
 * ventana entre la consulta DNS y la conexión (DNS rebinding) que esta
 * revisión no cierra; si la API llega a tener acceso a servicios internos
 * sensibles, la salida a internet tiene que pasar por un proxy de egreso.
 */

export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LinkError';
  }
}

export interface ReadLinkDeps {
  fetchImpl?: typeof fetch;
  /** Resuelve un nombre a sus IPs. Inyectable para probar sin red. */
  lookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
}

export interface LinkContent {
  /** URL final, después de las redirecciones. */
  url: string;
  title: string;
  description: string | null;
  /** Texto para el brief: descripción, pistas de estilo y texto visible. */
  text: string;
}

/** Más que esto no es una página de referencia, es una descarga. */
const MAX_BYTES = 3 * 1024 * 1024;
/** Texto que se guarda por enlace: el brief lee hasta 30 mil caracteres por fuente. */
const MAX_TEXT = 60_000;
const MAX_REDIRECTS = 3;

const resolverPorOmision = async (hostname: string) =>
  (await dnsLookup(hostname, { all: true })).map((r) => r.address);

export async function readLink(url: string, deps: ReadLinkDeps = {}): Promise<LinkContent> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolver = deps.lookup ?? resolverPorOmision;

  let actual = new URL(url);
  for (let salto = 0; salto <= MAX_REDIRECTS; salto++) {
    await verificarDestino(actual, resolver);

    let respuesta: Response;
    try {
      respuesta = await fetchImpl(actual, {
        redirect: 'manual',
        signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
        headers: {
          'user-agent': 'IdealizeBot/1.0 (+lector de fuentes de referencia)',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
        },
      });
    } catch {
      throw new LinkError('No se pudo abrir el enlace: no respondió a tiempo o no existe.');
    }

    if (respuesta.status >= 300 && respuesta.status < 400) {
      const destino = respuesta.headers.get('location');
      if (!destino) throw new LinkError('El enlace redirige sin decir a dónde.');
      actual = new URL(destino, actual);
      continue;
    }
    if (!respuesta.ok) {
      throw new LinkError(`El enlace respondió ${respuesta.status}: puede que pida iniciar sesión.`);
    }

    const tipo = respuesta.headers.get('content-type') ?? '';
    if (!/text\/html|application\/xhtml|text\/plain/i.test(tipo)) {
      throw new LinkError(
        'El enlace no es una página web. Para un PDF o un Word, descárgalo y súbelo como documento.',
      );
    }
    const cuerpo = await leerConTope(respuesta);
    return /html/i.test(tipo) ? desdeHtml(cuerpo, actual) : desdeTexto(cuerpo, actual);
  }
  throw new LinkError('El enlace redirige demasiadas veces.');
}

async function verificarDestino(url: URL, resolver: (h: string) => Promise<string[]>) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new LinkError('Solo se aceptan enlaces http o https.');
  }
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    throw new LinkError('Solo se aceptan enlaces en los puertos web estándar.');
  }
  if (url.username || url.password) throw new LinkError('El enlace no puede llevar credenciales.');

  const host = url.hostname.replace(/^\[|\]$/g, '');
  let direcciones: string[];
  try {
    direcciones = isIP(host) ? [host] : await resolver(host);
  } catch {
    throw new LinkError('No se encontró el sitio del enlace.');
  }
  if (direcciones.length === 0 || direcciones.some(esDireccionInterna)) {
    throw new LinkError('El enlace apunta a una dirección interna y no se puede leer.');
  }
}

/** Loopback, privadas, enlace local, CGNAT, multicast y reservadas, en IPv4 e IPv6. */
export function esDireccionInterna(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  return (
    v6 === '::' ||
    v6 === '::1' ||
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    /^fe[89ab]/.test(v6) ||
    v6.startsWith('ff')
  );
}

async function leerConTope(respuesta: Response): Promise<string> {
  const lector = respuesta.body?.getReader();
  if (!lector) return '';
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await lector.cancel();
      break;
    }
    partes.push(value);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(partes));
}

const ENTIDADES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  uuml: 'ü',
  iquest: '¿',
  iexcl: '¡',
};

function decodificar(texto: string): string {
  return texto.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entero, codigo: string) => {
    if (codigo.startsWith('#x') || codigo.startsWith('#X')) {
      return String.fromCodePoint(parseInt(codigo.slice(2), 16));
    }
    if (codigo.startsWith('#')) return String.fromCodePoint(Number(codigo.slice(1)));
    return ENTIDADES[codigo] ?? entero;
  });
}

function meta(html: string, nombre: string): string | null {
  const etiquetas = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const etiqueta of etiquetas) {
    const clave = /\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(etiqueta)?.[1];
    if (clave?.toLowerCase() !== nombre) continue;
    const valor = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(etiqueta)?.[1];
    if (valor?.trim()) return decodificar(valor.trim());
  }
  return null;
}

/** Colores y tipografías que declara la página: lo que el brief puede citar como estilo. */
export function pistasDeEstilo(html: string): string[] {
  const css = [
    ...(html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) ?? []),
    ...(html.match(/\sstyle\s*=\s*["'][^"']*["']/gi) ?? []),
  ].join('\n');

  const frecuencia = new Map<string, number>();
  for (const [hex] of css.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const clave = hex.toLowerCase();
    frecuencia.set(clave, (frecuencia.get(clave) ?? 0) + 1);
  }
  const colores = [...frecuencia.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([hex]) => hex);

  const tipografias = new Set<string>();
  for (const [, familia] of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const primera = familia!.split(',')[0]!.trim().replace(/^['"]|['"]$/g, '');
    if (primera && !/^(inherit|initial|var\()/i.test(primera)) tipografias.add(primera);
  }
  for (const [, familia] of html.matchAll(/fonts\.googleapis\.com\/css2?\?family=([^"'&:]+)/gi)) {
    tipografias.add(decodeURIComponent(familia!).replace(/\+/g, ' '));
  }

  const pistas: string[] = [];
  const tema = meta(html, 'theme-color');
  if (tema) pistas.push(`Color de tema declarado por la página: ${tema}.`);
  if (colores.length > 0) pistas.push(`Colores más usados en su CSS: ${colores.join(', ')}.`);
  if (tipografias.size > 0) {
    pistas.push(`Tipografías declaradas: ${[...tipografias].slice(0, 6).join(', ')}.`);
  }
  return pistas;
}

function textoVisible(html: string): string {
  return decodificar(
    html
      .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((linea) => linea.replace(/\s+/g, ' ').trim())
    .filter((linea) => linea.length > 0)
    .join('\n');
}

function desdeHtml(html: string, url: URL): LinkContent {
  const titulo =
    meta(html, 'og:title') ??
    decodificar(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, ' ').trim() ?? '');
  const descripcion = meta(html, 'description') ?? meta(html, 'og:description');
  const estilo = pistasDeEstilo(html);
  const cuerpo = textoVisible(html);

  const texto = [
    ...(descripcion ? [`Descripción: ${descripcion}`, ''] : []),
    ...(estilo.length > 0 ? ['Pistas de estilo visual:', ...estilo.map((p) => `- ${p}`), ''] : []),
    cuerpo,
  ]
    .join('\n')
    .trim()
    .slice(0, MAX_TEXT);

  if (texto === '') throw new LinkError('La página no tiene texto que leer.');
  return {
    url: url.toString(),
    title: (titulo || url.hostname).slice(0, 200),
    description: descripcion?.slice(0, 500) ?? null,
    text: texto,
  };
}

function desdeTexto(cuerpo: string, url: URL): LinkContent {
  const texto = cuerpo.trim().slice(0, MAX_TEXT);
  if (texto === '') throw new LinkError('La página no tiene texto que leer.');
  return { url: url.toString(), title: url.hostname, description: null, text: texto };
}
