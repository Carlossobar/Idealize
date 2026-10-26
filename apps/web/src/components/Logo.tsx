/** Trazo de la chispa: estrella de cuatro puntas con lados cóncavos, en una caja de 24×24. */
export const CHISPA_PATH = 'M12 0C12.9 6.6 17.4 11.1 24 12C17.4 12.9 12.9 17.4 12 24C11.1 17.4 6.6 12.9 0 12C6.6 11.1 11.1 6.6 12 0Z';

/** El símbolo de Idealize, solo. Hereda el color del texto salvo que se indique otro. */
export function Chispa({ size = 20, color = 'currentColor', title }: { size?: number; color?: string; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={color}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className="chispa"
    >
      <path d={CHISPA_PATH} />
    </svg>
  );
}

/**
 * Logo completo: chispa + "idea" + "lize". `dark` es para fondos oscuros (el
 * panel de marca del login); `mark` deja solo la chispa, para el riel de tablet.
 */
export function Logo({ tone = 'light', variant = 'full', size = 24 }: { tone?: 'light' | 'dark'; variant?: 'full' | 'mark'; size?: number }) {
  const acento = tone === 'dark' ? '#A5B4FC' : 'var(--accent)';
  if (variant === 'mark') return <Chispa size={size} color={acento} title="Idealize" />;
  return (
    <span className={`logo logo-${tone}`} style={{ fontSize: size }} aria-label="Idealize" role="img">
      <Chispa size={Math.round(size * 1.05)} color={acento} />
      <span className="logo-palabra" aria-hidden="true">
        <span className="logo-idea">idea</span>
        <span className="logo-lize">lize</span>
      </span>
    </span>
  );
}
