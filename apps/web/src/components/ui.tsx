import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { useAuthState } from '../auth/AuthContext';
import type { ProjectStatus } from '../projects/ProjectList';

/** Iniciales para el avatar: primera letra de las dos primeras palabras. */
export function initials(name: string): string {
  const partes = name.trim().split(/\s+/).filter(Boolean);
  return ((partes[0]?.[0] ?? '') + (partes[1]?.[0] ?? '')).toUpperCase() || '?';
}

const TONOS = ['var(--ink)', 'var(--accent)', '#B45309', '#0F766E', '#BE185D'];

/** Avatar con iniciales. El color sale del nombre, así una persona siempre tiene el mismo. */
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  const tono = TONOS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % TONOS.length];
  return (
    <span className="avatar" style={{ width: size, height: size, background: tono, fontSize: size * 0.36 }} title={name} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ names, max = 3 }: { names: string[]; max?: number }) {
  const visibles = names.slice(0, max);
  return (
    <span className="avatares" aria-label={`Miembros: ${names.join(', ')}`} role="img">
      {visibles.map((n) => (
        <Avatar key={n} name={n} />
      ))}
      {names.length > max && <span className="avatar avatar-mas">+{names.length - max}</span>}
    </span>
  );
}

/** Miga de pan con el chip de modo demo, como en el encabezado de cada pantalla. */
export function Breadcrumb({ items }: { items: { label: string; to?: string }[] }) {
  const { config } = useAuthState();
  return (
    <nav aria-label="Ruta" className="miga">
      <ol>
        {items.map((item, i) => (
          <li key={item.label}>
            {i > 0 && <ChevronRight size={14} aria-hidden="true" className="miga-sep" />}
            {item.to ? <Link to={item.to}>{item.label}</Link> : <span aria-current="page">{item.label}</span>}
          </li>
        ))}
      </ol>
      {config.llm.mode === 'demo' && (
        <span className="chip-demo" title="Los agentes responden con ejemplos guardados (golden set)">
          <span className="punto" aria-hidden="true" />
          modo demo
        </span>
      )}
    </nav>
  );
}

export const STATUS_LABEL: Record<ProjectStatus, string> = {
  revision: 'Esperando tu revisión',
  trabajando: 'Los agentes están trabajando',
  lista: 'Especificación lista',
  fallida: 'La última corrida falló',
  'sin-corrida': 'Sin empezar',
};

export function StatusDot({ status }: { status: ProjectStatus }) {
  return <span className={`punto-estado estado-${status}`} aria-hidden="true" />;
}
