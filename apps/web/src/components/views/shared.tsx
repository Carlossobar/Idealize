import { useState, type ReactNode } from 'react';
import type { HttpMethod } from '@idealize/schemas';
import { Icon, type IconName } from './icons';

/** Control segmentado (pestañas compactas) con semántica de tablist. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  dark = false,
}: {
  options: { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange(value: T): void;
  label: string;
  dark?: boolean;
}) {
  return (
    <div role="tablist" aria-label={label} className={`v-seg${dark ? ' v-seg--oscuro' : ''}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          className={`v-seg-opcion${o.value === value ? ' v-activa' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={14} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function CopyButton({ text, label = 'Copiar' }: { text: string; label?: string }) {
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1600);
    } catch {
      setCopiado(false);
    }
  };
  return (
    <button type="button" className="v-boton-chico" onClick={() => void copiar()}>
      <Icon name="copiar" size={13} />
      {copiado ? 'Copiado' : label}
    </button>
  );
}

/** Bloque de código con su botón de copiar. */
export function CodeBlock({ code, label, dark = false }: { code: string; label: string; dark?: boolean }) {
  return (
    <div className={`v-codigo${dark ? ' v-codigo--oscuro' : ''}`}>
      <div className="v-codigo-barra">
        <span>{label}</span>
        <CopyButton text={code} />
      </div>
      <pre tabIndex={0} aria-label={label}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MethodBadge({ method, size = 'normal' }: { method: HttpMethod; size?: 'normal' | 'chico' }) {
  return <span className={`v-metodo v-metodo--${method.toLowerCase()} v-metodo--${size}`}>{method}</span>;
}

export function Chip({ children, icon }: { children: ReactNode; icon?: IconName }) {
  return (
    <span className="v-chip">
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}

/** Rótulo en versalitas monoespaciadas, como los de las secciones del diseño. */
export function Eyebrow({ children, icon, accent = false }: { children: ReactNode; icon?: IconName; accent?: boolean }) {
  return (
    <p className={`v-ceja${accent ? ' v-ceja--acento' : ''}`}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </p>
  );
}

/** Descarga un texto como archivo, sin pasar por el servidor. */
export function downloadText(nombre: string, contenido: string | Blob, tipo = 'text/plain') {
  const blob = typeof contenido === 'string' ? new Blob([contenido], { type: tipo }) : contenido;
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Texto en minúsculas, sin tildes ni signos: la base de las comparaciones por palabras. */
export function normalize(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** JSON con sangría si el texto lo es; si no, el texto tal cual. */
export function prettyShape(shape: string | null): string | null {
  if (shape === null) return null;
  try {
    return JSON.stringify(JSON.parse(shape), null, 2);
  } catch {
    return shape;
  }
}
