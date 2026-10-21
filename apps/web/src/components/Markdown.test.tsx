import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

describe('Markdown', () => {
  it('formatea títulos, listas, tablas, código y énfasis', () => {
    const { container } = render(
      <Markdown
        source={[
          '# Especificación',
          '',
          'Un párrafo con **negrita**, `codigo` y *énfasis*.',
          '',
          '- uno',
          '  - uno.a',
          '- dos',
          '',
          '1. primero',
          '2. segundo',
          '',
          '| Tabla | Uso |',
          '|---|---|',
          '| turno | asignaciones |',
          '',
          '```sql',
          'select 1;',
          '```',
        ].join('\n')}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Especificación' })).toBeInTheDocument();
    expect(container.querySelector('strong')).toHaveTextContent('negrita');
    expect(container.querySelector('p code')).toHaveTextContent('codigo');
    expect(container.querySelector('em')).toHaveTextContent('énfasis');
    expect(container.querySelectorAll('ul > li')).toHaveLength(3);
    expect(container.querySelector('ul ul li')).toHaveTextContent('uno.a');
    expect(container.querySelectorAll('ol > li')).toHaveLength(2);
    expect(screen.getByRole('table')).toHaveTextContent('asignaciones');
    expect(container.querySelector('pre code')).toHaveTextContent('select 1;');
  });

  it('nunca inyecta HTML ni enlaces que no sean http(s)', () => {
    const { container } = render(
      <Markdown source={'<img src=x onerror="alert(1)"> [clic](javascript:alert(1)) [docs](https://example.com)'} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x');
    const enlaces = container.querySelectorAll('a');
    expect(enlaces).toHaveLength(1);
    expect(enlaces[0]).toHaveAttribute('href', 'https://example.com');
  });
});
