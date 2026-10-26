import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CopilotMessage } from '../api/client';
import { CopilotDrawer, type CopilotDrawerProps } from './CopilotDrawer';

const mensaje = (over: Partial<CopilotMessage>): CopilotMessage => ({
  id: 'm',
  projectId: 'p1',
  role: 'user',
  stage: 'data-model',
  content: '',
  suggestion: null,
  followUps: [],
  authorId: 'u1',
  createdAt: '2026-10-21T00:00:00.000Z',
  ...over,
});

const pregunta = mensaje({ id: 'q1', content: '¿Está bien el modelo para el resumen mensual?' });
const respuesta = mensaje({
  id: 'r1',
  role: 'assistant',
  authorId: null,
  content: 'Casi. Falta un índice para la consulta del mes.',
  suggestion: {
    kind: 'cambio',
    title: 'pedido (fecha, estado)',
    detail: 'Acelera el resumen mensual de RRHH',
    changeRequest: 'Agrega un índice sobre pedido (fecha, estado) para el resumen mensual.',
  },
  followUps: ['¿Y si un colaborador se va de la empresa?'],
});

const gate = { type: 'approve-stage' as const, stage: 'data-model' as const, candidate: {}, warnings: [] };

function montar(props: Partial<CopilotDrawerProps> = {}) {
  const onRequestChange = vi.fn().mockResolvedValue(undefined);
  render(
    <CopilotDrawer
      projectId="p1"
      open
      onClose={vi.fn()}
      stage="data-model"
      gate={gate}
      canEdit
      onRequestChange={onRequestChange}
      tables={4}
      documents={2}
      {...props}
    />,
  );
  return { onRequestChange };
}

const responder = (post: () => Response) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? post() : new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    ),
  );

afterEach(() => vi.unstubAllGlobals());

describe('Copiloto', () => {
  it('muestra el contexto y las preguntas de la etapa', async () => {
    responder(() => new Response('{}', { status: 500 }));
    montar();
    expect(screen.getByText(/Etapa: Modelo de datos/)).toBeInTheDocument();
    expect(screen.getByText('4 tablas')).toBeInTheDocument();
    expect(screen.getByText('2 documentos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Me falta alguna tabla/ })).toBeInTheDocument();
    expect(await screen.findByText(/Pregúntame por el proyecto/)).toBeInTheDocument();
  });

  it('con Enter envía la pregunta y muestra la respuesta con su sugerencia', async () => {
    responder(() => new Response(JSON.stringify({ question: pregunta, reply: respuesta }), { status: 201 }));
    const { onRequestChange } = montar();

    await userEvent.type(screen.getByLabelText('Pregunta para el Copiloto'), `${pregunta.content}{enter}`);

    expect(await screen.findByText(/Falta un índice/)).toBeInTheDocument();
    expect(screen.getByText('pedido (fecha, estado)')).toBeInTheDocument();
    // Las preguntas de seguimiento de la respuesta encabezan las sugeridas.
    expect(screen.getByRole('button', { name: /colaborador se va/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Pedir este cambio/ }));
    expect(onRequestChange).toHaveBeenCalledWith(respuesta.suggestion!.changeRequest);
    expect(await screen.findByText(/Se lo pediste al agente/)).toBeInTheDocument();
  });

  it('sin un gate abierto en esa etapa, la sugerencia no se puede pedir', async () => {
    responder(() => new Response(JSON.stringify({ question: pregunta, reply: respuesta }), { status: 201 }));
    montar({ gate: null });
    await userEvent.type(screen.getByLabelText('Pregunta para el Copiloto'), 'hola{enter}');
    expect(await screen.findByText('pedido (fecha, estado)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pedir este cambio/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.queryByText('pedido (fecha, estado)')).not.toBeInTheDocument();
  });

  it('si el Copiloto no está disponible, avisa y la pregunta vuelve a la caja', async () => {
    responder(
      () => new Response(JSON.stringify({ error: 'COPILOTO_NO_DISPONIBLE', message: 'El Copiloto no está disponible.' }), { status: 502 }),
    );
    montar();
    const caja = screen.getByLabelText('Pregunta para el Copiloto');
    await userEvent.type(caja, '¿Qué índices conviene agregar?{enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('El Copiloto no está disponible.');
    expect(caja).toHaveValue('¿Qué índices conviene agregar?');
  });

  it('Shift+Enter agrega una línea en vez de enviar', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    montar();
    await userEvent.type(screen.getByLabelText('Pregunta para el Copiloto'), 'uno{Shift>}{Enter}{/Shift}dos');
    expect(screen.getByLabelText('Pregunta para el Copiloto')).toHaveValue('uno\ndos');
    expect(fetch.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
  });
});
