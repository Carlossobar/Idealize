import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AgentWorking } from './AgentWorking';

const hace90s = () => new Date(Date.now() - 90_000).toISOString();

describe('espera de una etapa', () => {
  it('muestra el paso real: mientras validan, el especialista ya entregó', () => {
    render(
      <AgentWorking
        stage="data-model"
        progress={{ stage: 'data-model', step: 'validating', attempt: 1 }}
        queued={false}
        since={hace90s()}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'V1 y V2 revisan la propuesta de A2 DataModel.',
    );
    expect(screen.getByText('A2 DataModel redacta la propuesta').closest('li')).toHaveClass(
      'paso-hecho',
    );
    expect(screen.getByText('V1 y V2 la revisan').closest('li')).toHaveClass('paso-activo');
    expect(screen.getByLabelText('Tiempo transcurrido')).toHaveTextContent('1:30');
  });

  it('en un reintento dice que el especialista corrige lo que encontró V1', () => {
    render(
      <AgentWorking
        stage="frontend-design"
        progress={{ stage: 'frontend-design', step: 'specialist', attempt: 2 }}
        queued={false}
        since={hace90s()}
      />,
    );
    expect(
      screen.getByText('A4 UX Designer corrige lo que encontró V1 (intento 2)').closest('li'),
    ).toHaveClass('paso-activo');
  });

  it('en cola, ningún paso está en curso', () => {
    const { container } = render(
      <AgentWorking stage="problem-definition" progress={null} queued since={hace90s()} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Corrida en cola.');
    expect(container.querySelector('.paso-activo')).toBeNull();
  });
});
