import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApprovalGate, BlockersPanel } from './StageGate';

const pregunta = {
  id: 'cancelacion',
  stage: 'mvp-scope' as const,
  question: '¿Se puede cancelar un pedido después del corte?',
  severity: 'blocking' as const,
  rationale: 'Cambia el monto que se descuenta.',
  suggestedAnswers: ['No, queda firme'],
  fallbackAssumption: null,
  answer: null,
  answeredBy: null,
  answeredAt: null,
};

describe('panel de bloqueantes (ID-71)', () => {
  it('no ofrece aprobar: solo responder, y recién cuando todo está respondido', async () => {
    const onAnswer = vi.fn().mockResolvedValue(undefined);
    render(<BlockersPanel gate={{ type: 'answer-blockers', stage: 'mvp-scope', questions: [pregunta] }} canEdit onAnswer={onAnswer} />);

    expect(screen.queryByRole('button', { name: /Aprobar/ })).not.toBeInTheDocument();
    const responder = screen.getByRole('button', { name: 'Responder y continuar' });
    expect(responder).toBeDisabled();

    // La respuesta sugerida es un atajo (ID-69).
    await userEvent.click(screen.getByRole('button', { name: 'No, queda firme' }));
    expect(responder).toBeEnabled();
    await userEvent.click(responder);
    expect(onAnswer).toHaveBeenCalledWith({ cancelacion: 'No, queda firme' });
  });

  it('un lector ve las preguntas pero no puede responderlas', () => {
    render(<BlockersPanel gate={{ type: 'answer-blockers', stage: 'mvp-scope', questions: [pregunta] }} canEdit={false} onAnswer={vi.fn()} />);
    expect(screen.getByText(pregunta.question)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Responder y continuar' })).not.toBeInTheDocument();
  });
});

describe('gate de aprobación (ID-73)', () => {
  const gate = { type: 'approve-stage' as const, stage: 'data-model' as const, candidate: { entities: [] }, warnings: [] };

  it('pedir cambios manda una nota por línea', async () => {
    const onDecide = vi.fn().mockResolvedValue(undefined);
    render(<ApprovalGate gate={gate} canEdit onDecide={onDecide} />);

    await userEvent.click(screen.getByRole('button', { name: 'Pedir cambios' }));
    await userEvent.type(screen.getByLabelText(/Qué hay que cambiar/), 'Agrega el autor{enter}Quita la tabla de notificaciones');
    await userEvent.click(screen.getByRole('button', { name: 'Devolver al agente' }));

    expect(onDecide).toHaveBeenCalledWith({
      decision: 'reject',
      notes: ['Agrega el autor', 'Quita la tabla de notificaciones'],
    });
  });

  it('una edición que no cumple el esquema no sale del navegador', async () => {
    const onDecide = vi.fn();
    render(<ApprovalGate gate={gate} canEdit onDecide={onDecide} />);

    await userEvent.click(screen.getByRole('button', { name: 'Editar a mano' }));
    await userEvent.click(screen.getByRole('button', { name: 'Aprobar con mis cambios' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('entities');
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('un lector no ve los botones de decisión', () => {
    render(<ApprovalGate gate={gate} canEdit={false} onDecide={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Aprobar etapa' })).not.toBeInTheDocument();
  });
});
