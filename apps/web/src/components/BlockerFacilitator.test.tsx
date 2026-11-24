import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OpenQuestion } from '@idealize/schemas';
import { useBlockerFacilitator } from './BlockerFacilitator';

function pregunta(id: string, question: string, suggestedAnswers: string[]): OpenQuestion {
  return {
    id,
    stage: 'mvp-scope',
    question,
    severity: 'blocking',
    rationale: `Por qué ${id}`,
    suggestedAnswers,
    fallbackAssumption: null,
    answer: null,
    answeredBy: null,
    answeredAt: null,
  };
}

const gate = {
  type: 'answer-blockers' as const,
  stage: 'mvp-scope' as const,
  questions: [pregunta('cancelacion', '¿Se puede cancelar después del corte?', ['No, queda firme']), pregunta('multi-organizacion', '¿Hay varias organizaciones?', ['Una sola'])],
};

/** Monta el hilo, la barra y un compositor mínimo, como lo hace el chat. */
function Arnes({ onAnswer, canEdit = true }: { onAnswer(a: Record<string, string>): Promise<void>; canEdit?: boolean }) {
  const f = useBlockerFacilitator({ projectId: 'p1', gate, canEdit, onAnswer, onCite: vi.fn() });
  return (
    <>
      {f.hilo}
      {f.barra}
      {f.compositor && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const campo = e.currentTarget.elements.namedItem('texto') as HTMLInputElement;
            f.compositor!.onSubmit(campo.value);
            campo.value = '';
          }}
        >
          <input name="texto" aria-label="compositor" placeholder={f.compositor.placeholder} />
        </form>
      )}
    </>
  );
}

describe('facilitador de bloqueantes', () => {
  it('pregunta de a una, acepta un atajo o texto libre y manda todo junto', async () => {
    const onAnswer = vi.fn().mockResolvedValue(undefined);
    render(<Arnes onAnswer={onAnswer} />);

    // Solo la primera pregunta está a la vista; la segunda espera su turno.
    expect(screen.getByText('¿Se puede cancelar después del corte?')).toBeInTheDocument();
    expect(screen.queryByText('¿Hay varias organizaciones?')).not.toBeInTheDocument();
    const continuar = screen.getByRole('button', { name: /Responder y continuar/ });
    expect(continuar).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'No, queda firme' }));
    expect(screen.getByText('¿Hay varias organizaciones?')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Responde la pregunta 2 de 2…')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('compositor'), 'Dos colegios, datos separados{enter}');
    expect(screen.getByText('Listo, con esto el agente puede seguir. Esto es lo que le voy a pasar:')).toBeInTheDocument();
    expect(screen.queryByLabelText('compositor')).not.toBeInTheDocument();

    await userEvent.click(continuar);
    expect(onAnswer).toHaveBeenCalledWith({ cancelacion: 'No, queda firme', 'multi-organizacion': 'Dos colegios, datos separados' });
  });

  it('una respuesta se puede cambiar antes de enviar', async () => {
    render(<Arnes onAnswer={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'No, queda firme' }));
    await userEvent.click(screen.getByRole('button', { name: /Cambiar/ }));
    expect(screen.getByPlaceholderText('Responde la pregunta 1 de 2…')).toBeInTheDocument();
  });

  it('un lector ve la pregunta pero no responde', () => {
    render(<Arnes onAnswer={vi.fn()} canEdit={false} />);
    expect(screen.getByText('¿Se puede cancelar después del corte?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'No, queda firme' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Responder y continuar/ })).not.toBeInTheDocument();
  });
});
