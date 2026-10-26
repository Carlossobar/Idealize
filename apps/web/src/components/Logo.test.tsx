import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Logo } from './Logo';

describe('logo', () => {
  it('se anuncia como Idealize y pinta "idea" + "lize" con la chispa', () => {
    const { container } = render(<Logo />);
    expect(screen.getByRole('img', { name: 'Idealize' })).toBeInTheDocument();
    expect(container.querySelector('.logo-idea')).toHaveTextContent('idea');
    expect(container.querySelector('.logo-lize')).toHaveTextContent('lize');
    expect(container.querySelector('svg path')).toBeInTheDocument();
  });

  it('en fondo oscuro la chispa va en lavanda', () => {
    const { container } = render(<Logo tone="dark" />);
    expect(container.querySelector('.logo-dark svg')).toHaveAttribute('fill', '#A5B4FC');
  });

  it('la variante de solo símbolo no muestra la palabra', () => {
    const { container } = render(<Logo variant="mark" />);
    expect(screen.getByRole('img', { name: 'Idealize' })).toBeInTheDocument();
    expect(container.querySelector('.logo-palabra')).toBeNull();
  });
});
