import { createContext, useContext, type ReactNode } from 'react';
import { CitationChip } from './Citations';

/**
 * Markdown de los documentos finales (A6), presentado como documento y no como
 * texto crudo.
 *
 * Cubre lo que A6 escribe —títulos, párrafos, listas, tablas, bloques de
 * código, citas y separadores— y arma elementos de React directamente: nunca
 * se inyecta HTML, así que un documento no puede meter marcado propio en la
 * página. Lo que no reconoce se muestra como párrafo, sin perder texto.
 */
export function Markdown({ source, onCite, className }: { source: string; onCite?: (n: number) => void; className?: string }) {
  return (
    <CitaContext.Provider value={onCite ?? null}>
      <div className={className ? `markdown ${className}` : 'markdown'}>{parseBlocks(source)}</div>
    </CitaContext.Provider>
  );
}

/** Quién abre una cita `[n]` a una fuente. Sin él, las citas se muestran como texto. */
const CitaContext = createContext<((n: number) => void) | null>(null);
const CITA = /(\[\d{1,3}\])/;

/** Texto plano con citas `[n]`: cada cita es una ficha que abre su fuente. */
function TextoConCitas({ texto }: { texto: string }) {
  const onCite = useContext(CitaContext);
  return (
    <>
      {texto.split(CITA).map((parte, i) => {
        const n = /^\[(\d{1,3})\]$/.exec(parte);
        return n ? <CitationChip key={i} n={Number(n[1])} {...(onCite ? { onCite } : {})} /> : parte;
      })}
    </>
  );
}

const conCitas = (texto: string, k: number): ReactNode => (CITA.test(texto) ? <TextoConCitas key={`c${k}`} texto={texto} /> : texto);

const LISTA = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

function parseBlocks(source: string): ReactNode[] {
  const lineas = source.replace(/\r\n?/g, '\n').split('\n');
  const bloques: ReactNode[] = [];
  let i = 0;

  while (i < lineas.length) {
    const linea = lineas[i]!;
    const clave = `b${bloques.length}`;

    if (linea.trim() === '') {
      i += 1;
      continue;
    }

    const cerco = /^```\s*(\S*)/.exec(linea);
    if (cerco) {
      const codigo: string[] = [];
      i += 1;
      while (i < lineas.length && !lineas[i]!.startsWith('```')) codigo.push(lineas[i++]!);
      i += 1;
      bloques.push(
        <pre key={clave} className="markdown-codigo" data-lenguaje={cerco[1] || undefined}>
          <code>{codigo.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const titulo = /^(#{1,6})\s+(.*)$/.exec(linea);
    if (titulo) {
      const nivel = Math.min(titulo[1]!.length + 1, 6);
      const Tag = `h${nivel}` as 'h2';
      bloques.push(<Tag key={clave}>{inline(titulo[2]!.replace(/\s+#+\s*$/, ''))}</Tag>);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(linea)) {
      bloques.push(<hr key={clave} />);
      i += 1;
      continue;
    }

    if (esFilaTabla(linea) && i + 1 < lineas.length && /^\s*\|?\s*:?-{2,}/.test(lineas[i + 1]!)) {
      const cabecera = celdas(linea);
      i += 2;
      const filas: string[][] = [];
      while (i < lineas.length && esFilaTabla(lineas[i]!)) filas.push(celdas(lineas[i++]!));
      bloques.push(
        <div key={clave} className="markdown-tabla">
          <table>
            <thead>
              <tr>
                {cabecera.map((c, k) => (
                  <th key={k}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map((fila, f) => (
                <tr key={f}>
                  {cabecera.map((_, k) => (
                    <td key={k}>{inline(fila[k] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (linea.startsWith('>')) {
      const cita: string[] = [];
      while (i < lineas.length && lineas[i]!.startsWith('>')) cita.push(lineas[i++]!.replace(/^>\s?/, ''));
      bloques.push(<blockquote key={clave}>{parseBlocks(cita.join('\n'))}</blockquote>);
      continue;
    }

    if (LISTA.test(linea)) {
      const items: string[] = [];
      while (i < lineas.length && lineas[i]!.trim() !== '' && (LISTA.test(lineas[i]!) || /^\s{2,}\S/.test(lineas[i]!))) {
        items.push(lineas[i++]!);
      }
      bloques.push(<Lista key={clave} lineas={items} />);
      continue;
    }

    const parrafo: string[] = [];
    while (
      i < lineas.length &&
      lineas[i]!.trim() !== '' &&
      !/^(#{1,6}\s|```|>)/.test(lineas[i]!) &&
      !LISTA.test(lineas[i]!) &&
      !esFilaTabla(lineas[i]!)
    ) {
      parrafo.push(lineas[i++]!.trim());
    }
    if (parrafo.length === 0) {
      // Una línea que ninguna regla consume (p. ej. una fila de tabla suelta):
      // se muestra tal cual antes que perderla.
      parrafo.push(lineas[i++]!.trim());
    }
    bloques.push(<p key={clave}>{inline(parrafo.join(' '))}</p>);
  }
  return bloques;
}

/** Lista con un nivel de anidación por sangría, que es lo que A6 usa. */
function Lista({ lineas }: { lineas: string[] }) {
  const base = LISTA.exec(lineas[0]!)!;
  const ordenada = /\d/.test(base[2]!);
  const sangriaBase = base[1]!.length;
  const items: { texto: string; hijos: string[] }[] = [];

  for (const linea of lineas) {
    const m = LISTA.exec(linea);
    if (m && m[1]!.length <= sangriaBase) items.push({ texto: m[3]!, hijos: [] });
    else if (items.length > 0) {
      if (m) items[items.length - 1]!.hijos.push(linea);
      else items[items.length - 1]!.texto += ` ${linea.trim()}`;
    }
  }

  const Tag = ordenada ? 'ol' : 'ul';
  return (
    <Tag>
      {items.map((item, k) => (
        <li key={k}>
          {inline(item.texto)}
          {item.hijos.length > 0 && <Lista lineas={item.hijos} />}
        </li>
      ))}
    </Tag>
  );
}

const esFilaTabla = (linea: string) => /^\s*\|.*\|\s*$/.test(linea);

const celdas = (linea: string) =>
  linea
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Énfasis, código y enlaces dentro de una línea. */
export function inline(texto: string): ReactNode[] {
  const partes: ReactNode[] = [];
  const patron = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))/g;
  let ultimo = 0;
  let m: RegExpExecArray | null;

  while ((m = patron.exec(texto)) !== null) {
    if (m.index > ultimo) partes.push(conCitas(texto.slice(ultimo, m.index), partes.length));
    const t = m[0];
    const k = partes.length;
    if (m[1]) partes.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (m[2]) partes.push(<strong key={k}>{inline(t.slice(2, -2))}</strong>);
    else if (m[3]) partes.push(<em key={k}>{inline(t.slice(1, -1))}</em>);
    else {
      const [, etiqueta, url] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)!;
      // Solo enlaces http(s): un `javascript:` en un documento generado no
      // debe convertirse en algo clicable.
      partes.push(
        /^https?:\/\//i.test(url!) ? (
          <a key={k} href={url} target="_blank" rel="noreferrer noopener">
            {etiqueta}
          </a>
        ) : (
          etiqueta
        ),
      );
    }
    ultimo = m.index + t.length;
  }
  if (ultimo < texto.length) partes.push(conCitas(texto.slice(ultimo), partes.length));
  return partes;
}
