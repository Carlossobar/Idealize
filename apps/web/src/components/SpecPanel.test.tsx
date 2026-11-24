import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OpenQuestion } from '@idealize/schemas';
import discovery from '../../../../packages/agents/test/golden/a1/rotacion-soporte.output.json';
import { SpecPanel, specPoints } from './SpecPanel';

function pregunta(severity: OpenQuestion['severity'], answer: string | null, extra: Partial<OpenQuestion> = {}): OpenQuestion {
  return {
    id: `p-${severity}-${answer ?? 'abierta'}`,
    stage: 'problem-definition',
    question: `¿Pregunta ${severity}?`,
    severity,
    rationale: 'Porque sí.',
    suggestedAnswers: [],
    fallbackAssumption: severity === 'deferrable' ? 'Se asume que no.' : null,
    answer,
    answeredBy: null,
    answeredAt: null,
    ...extra,
  };
}

describe('puntos de definición', () => {
  it('un discovery completo cumple los nueve puntos', () => {
    const puntos = specPoints('problem-definition', discovery, [], []);
    expect(puntos).toHaveLength(9);
    expect(puntos.filter((p) => !p.done)).toEqual([]);
  });

  it('sin propuesta, todo queda pendiente salvo los bloqueantes', () => {
    const puntos = specPoints('problem-definition', undefined, [], []);
    expect(puntos.filter((p) => p.done).map((p) => p.label)).toEqual(['Sin preguntas bloqueantes']);
  });

  it('una bloqueante sin responder deja el punto pendiente; respondida, no', () => {
    const abierta = specPoints('mvp-scope', discovery, [pregunta('blocking', null)], []);
    expect(abierta.find((p) => p.label === 'Sin preguntas bloqueantes')?.done).toBe(false);
    const respondida = specPoints('mvp-scope', discovery, [pregunta('blocking', 'Sí')], []);
    expect(respondida.find((p) => p.label === 'Sin preguntas bloqueantes')?.done).toBe(true);
  });
});

describe('panel de especificación', () => {
  it('muestra bloqueantes con su respuesta y lo que requiere precisión, sin repetir los supuestos', () => {
    render(
      <SpecPanel
        stage="target-users"
        candidate={discovery}
        questions={[
          pregunta('blocking', 'Una sola organización'),
          pregunta('deferrable', null),
          // De otra sección: no se muestra en el Discovery.
          pregunta('deferrable', null, { id: 'otra', stage: 'data-model', question: '¿Otra sección?' }),
        ]}
        warnings={[]}
        status={{ kind: 'review' }}
      />,
    );
    expect(screen.getByText('9 de 9 puntos de definición completos.')).toBeInTheDocument();
    // En la lista de bloqueantes y en el detalle de su punto.
    expect(screen.getAllByText('Una sola organización').length).toBeGreaterThan(0);
    expect(screen.getByText('¿Pregunta deferrable?')).toBeInTheDocument();
    expect(screen.getByText('Se asume que no.')).toBeInTheDocument();
    expect(screen.queryByText('¿Otra sección?')).not.toBeInTheDocument();
    // Los supuestos se revisan en el chat, junto a la propuesta.
    expect(screen.queryByText(discovery.mvpScope.assumptions[0]!)).not.toBeInTheDocument();
  });
});

describe('lo acordado en cada punto', () => {
  it('un clic en un punto muestra lo que quedó definido', async () => {
    render(<SpecPanel stage="problem-definition" candidate={discovery} questions={[]} warnings={[]} status={{ kind: 'review' }} />);
    const punto = screen.getByText('Resultado esperado definido').closest('details')!;
    expect(punto).not.toHaveAttribute('open');

    await userEvent.click(screen.getByText('Resultado esperado definido'));
    expect(punto).toHaveAttribute('open');
    const metrica = discovery.problem.successMetrics[0]!;
    expect(punto).toHaveTextContent(metrica.metric);
    expect(punto).toHaveTextContent(metrica.target);
  });

  it('en las etapas de diseño, los puntos son los de esa etapa', () => {
    const puntos = specPoints('data-model', undefined, [], []);
    expect(puntos.map((p) => p.label)).toEqual([
      'Entidades definidas',
      'Relaciones declaradas',
      'Índices justificados',
      'Sin contradicciones sin resolver',
      'Sin preguntas bloqueantes',
    ]);
  });
});

describe('con las salidas golden de cada agente', () => {
  const golden = import.meta.glob<{ default: unknown }>('../../../../packages/agents/test/golden/a{2,3,4,5}/*.output.json', { eager: true });
  // La golden de A6 son las piezas que redacta el modelo, no los documentos armados que se revisan.
  const etapa = { a2: 'data-model', a3: 'api-design', a4: 'frontend-design', a5: 'architecture' } as const;

  it.each(Object.entries(golden))('%s: sus puntos están completos y su detalle se muestra', (ruta, modulo) => {
    const agente = /golden\/(a\d)\//.exec(ruta)![1] as keyof typeof etapa;
    const puntos = specPoints(etapa[agente], modulo.default, [], []);
    expect(puntos.filter((p) => !p.done).map((p) => p.label)).toEqual([]);
    const { unmount } = render(<SpecPanel stage={etapa[agente]} candidate={modulo.default} questions={[]} warnings={[]} status={{ kind: 'review' }} />);
    expect(screen.queryByText('Todavía no está definido en la propuesta.')).not.toBeInTheDocument();
    unmount();
  });
});
