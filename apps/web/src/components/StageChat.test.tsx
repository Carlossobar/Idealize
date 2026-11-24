import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CopilotMessage } from '../api/client';
import { StageChat, type StageChatProps } from './StageChat';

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

function montar(props: Partial<StageChatProps> = {}) {
  const onRequestChange = vi.fn().mockResolvedValue(undefined);
  const onCite = vi.fn();
  const onAttach = vi.fn();
  render(
    <StageChat
      projectId="p1"
      stage="data-model"
      agent="A2 DataModel"
      gate={gate}
      canEdit
      onRequestChange={onRequestChange}
      onCite={onCite}
      onAttach={onAttach}
      sourceCount={2}
      {...props}
    />,
  );
  return { onRequestChange, onCite, onAttach };
}

const responder = (post: () => Response) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? post() : new Response(JSON.stringify({ messages: [] }), { status: 200 }),
    ),
  );

afterEach(() => vi.unstubAllGlobals());

describe('chat de la etapa', () => {
  it('presenta la etapa con su agente, las preguntas sugeridas y las fuentes', async () => {
    responder(() => new Response('{}', { status: 500 }));
    const { onAttach } = montar();
    expect(screen.getByText('A2 DataModel · Modelo de datos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Me falta alguna tabla/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Fuentes \(2\)/ }));
    expect(onAttach).toHaveBeenCalled();
  });

  it('muestra solo la conversación de la etapa que se está mirando', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            messages: [
              mensaje({ id: 'a', content: 'Pregunta sobre datos' }),
              mensaje({ id: 'b', stage: 'api-design', content: 'Pregunta sobre la API' }),
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    montar();
    expect(await screen.findByText('Pregunta sobre datos')).toBeInTheDocument();
    expect(screen.queryByText('Pregunta sobre la API')).not.toBeInTheDocument();
  });

  it('las citas [n] de una respuesta abren la fuente', async () => {
    responder(
      () =>
        new Response(
          JSON.stringify({ question: pregunta, reply: { ...respuesta, content: 'Tu guía de marca usa verde [2].', suggestion: null } }),
          { status: 201 },
        ),
    );
    const { onCite } = montar();
    await userEvent.type(screen.getByLabelText('Mensaje para el Copiloto'), 'colores{enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'Ver la fuente 2' }));
    expect(onCite).toHaveBeenCalledWith(2);
  });

  it('con Enter envía la pregunta y muestra la respuesta con su sugerencia', async () => {
    responder(() => new Response(JSON.stringify({ question: pregunta, reply: respuesta }), { status: 201 }));
    const { onRequestChange } = montar();

    await userEvent.type(screen.getByLabelText('Mensaje para el Copiloto'), `${pregunta.content}{enter}`);

    expect(await screen.findByText(/Falta un índice/)).toBeInTheDocument();
    expect(screen.getByText('pedido (fecha, estado)')).toBeInTheDocument();
    // Las preguntas de seguimiento de la respuesta encabezan las sugeridas.
    expect(screen.getByRole('button', { name: /colaborador se va/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Pedir este cambio/ }));
    expect(onRequestChange).toHaveBeenCalledWith(respuesta.suggestion!.changeRequest);
    expect(await screen.findByText(/Se lo pediste al agente/)).toBeInTheDocument();
  });

  it('el hilo es cronológico: lo conversado antes del trabajo queda arriba y lo posterior, abajo', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            messages: [
              mensaje({ id: 'viejo', content: 'Pregunta de antes', createdAt: '2026-11-23T10:00:00.000Z' }),
              mensaje({ id: 'nuevo', content: 'Pregunta de después', createdAt: '2026-11-23T12:00:00.000Z' }),
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    montar({ work: <p>Trabajo del agente</p>, workSince: '2026-11-23T11:00:00.000Z' });
    const antes = await screen.findByText('Pregunta de antes');
    const trabajo = screen.getByText('Trabajo del agente');
    const despues = screen.getByText('Pregunta de después');
    expect(antes.compareDocumentPosition(trabajo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(trabajo.compareDocumentPosition(despues) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('mientras el Copiloto piensa, se van las sugeridas y aparece el agente; al responder, vuelven', async () => {
    let entregar: (r: Response) => void = () => undefined;
    responder(() => new Promise<Response>((resolve) => (entregar = resolve)) as unknown as Response);
    montar({ userName: 'Carlos Escobar' });

    await userEvent.type(screen.getByLabelText('Mensaje para el Copiloto'), `${pregunta.content}{enter}`);
    expect(await screen.findByText('Pensando la respuesta…')).toBeInTheDocument();
    expect(screen.getByText('Carlos Escobar')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Preguntas sugeridas' })).not.toBeInTheDocument();

    entregar(new Response(JSON.stringify({ question: pregunta, reply: respuesta }), { status: 201 }));
    expect(await screen.findByText(/Falta un índice/)).toBeInTheDocument();
    expect(screen.queryByText('Pensando la respuesta…')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Preguntas sugeridas' })).toBeInTheDocument();
  });

  it('sin un gate abierto en esa etapa, la sugerencia no se puede pedir', async () => {
    responder(() => new Response(JSON.stringify({ question: pregunta, reply: respuesta }), { status: 201 }));
    montar({ gate: null });
    await userEvent.type(screen.getByLabelText('Mensaje para el Copiloto'), 'hola{enter}');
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
    const caja = screen.getByLabelText('Mensaje para el Copiloto');
    await userEvent.type(caja, '¿Qué índices conviene agregar?{enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('El Copiloto no está disponible.');
    expect(caja).toHaveValue('¿Qué índices conviene agregar?');
  });

  it('Shift+Enter agrega una línea en vez de enviar', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ messages: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    montar();
    await userEvent.type(screen.getByLabelText('Mensaje para el Copiloto'), 'uno{Shift>}{Enter}{/Shift}dos');
    expect(screen.getByLabelText('Mensaje para el Copiloto')).toHaveValue('uno\ndos');
    expect(fetch.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
  });
});
