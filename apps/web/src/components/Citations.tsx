import type { ReactNode } from 'react';

/**
 * Texto de una respuesta con `código`, **negritas** y citas a fuentes `[n]`.
 * Las citas son botones: abren la fuente en la columna de fuentes, como en un cuaderno de
 * investigación. Sin `onCite`, se muestran como texto.
 */
export function RichText({ content, onCite }: { content: string; onCite?: (n: number) => void }) {
  return (
    <>
      {content.split(/\n{2,}/).map((parrafo, i) => (
        <p key={i}>{inline(parrafo, onCite)}</p>
      ))}
    </>
  );
}

export function inline(texto: string, onCite?: (n: number) => void): ReactNode[] {
  return texto.split(/(`[^`]+`|\*\*[^*]+\*\*|\[\d{1,3}\])/).map((parte, i) => {
    if (parte.startsWith('`') && parte.endsWith('`') && parte.length > 2) return <code key={i}>{parte.slice(1, -1)}</code>;
    if (parte.startsWith('**') && parte.endsWith('**') && parte.length > 4) return <strong key={i}>{parte.slice(2, -2)}</strong>;
    const cita = /^\[(\d{1,3})\]$/.exec(parte);
    if (cita) return <CitationChip key={i} n={Number(cita[1])} {...(onCite ? { onCite } : {})} />;
    return parte;
  });
}

export function CitationChip({ n, onCite, title }: { n: number; onCite?: (n: number) => void; title?: string }) {
  if (!onCite) {
    return (
      <span className="cita" title={title}>
        {n}
      </span>
    );
  }
  return (
    <button type="button" className="cita" onClick={() => onCite(n)} aria-label={`Ver la fuente ${n}${title ? `: ${title}` : ''}`} title={title}>
      {n}
    </button>
  );
}
