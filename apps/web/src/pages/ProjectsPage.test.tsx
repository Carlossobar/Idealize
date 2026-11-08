import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { PublicConfig } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import { ProjectListProvider } from '../projects/ProjectList';
import { ProjectsPage, titleFromIdea } from './ProjectsPage';

const config: PublicConfig = {
  llm: { mode: 'demo' },
  demoIdeas: [{ id: 'colaciones', title: 'Pedidos de colaciones', rawIdea: 'Somos un casino de 300 personas.' }],
  auth: { local: true, entraId: false, clerk: null },
};

const proyecto = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Pedidos de colaciones',
  rawIdea: 'Somos un casino de 300 personas.',
  ownerId: 'u1',
  currentStage: 'problem-definition',
  createdAt: '2026-10-21T00:00:00.000Z',
  updatedAt: '2026-10-21T00:00:00.000Z',
  version: 1,
};

afterEach(() => vi.unstubAllGlobals());

describe('título derivado de la idea', () => {
  it('toma la primera frase', () => {
    expect(titleFromIdea('Pedidos de colaciones. Hoy se anota en una hoja.')).toBe('Pedidos de colaciones');
  });

  it('corta en una palabra completa si pasa de 60 caracteres', () => {
    const titulo = titleFromIdea('Somos una fundación que hace operativos sociales los fines de semana y coordinamos voluntarios');
    expect(titulo.length).toBeLessThanOrEqual(61);
    expect(titulo.endsWith('…')).toBe(true);
    expect(titulo).not.toMatch(/\s…$/);
  });
});

describe('nueva idea (desktop-02)', () => {
  it('crea el proyecto, sube los documentos y lanza el Discovery antes de abrirlo', async () => {
    const llamadas: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const metodo = init?.method ?? 'GET';
        llamadas.push(`${metodo} ${url}`);
        if (metodo === 'GET' && url === '/api/proyectos') return new Response(JSON.stringify({ projects: [] }), { status: 200 });
        if (metodo === 'POST' && url === '/api/proyectos') return new Response(JSON.stringify(proyecto), { status: 201 });
        return new Response(JSON.stringify({ id: 'x' }), { status: 201 });
      }),
    );

    render(
      <AuthProvider config={config}>
        <ProjectListProvider>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route path="/" element={<ProjectsPage />} />
              <Route path="/proyectos/:id" element={<p>Página del proyecto</p>} />
            </Routes>
          </MemoryRouter>
        </ProjectListProvider>
      </AuthProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Empieza con tu primera idea' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Ideas de ejemplo/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Pedidos de colaciones' }));
    await userEvent.upload(screen.getByLabelText('Documentos del proyecto'), new File(['acta'], 'acta.md'));
    expect(screen.getByText('acta.md')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Empezar Discovery/ }));

    expect(await screen.findByText('Página del proyecto')).toBeInTheDocument();
    const crear = (vi.mocked(fetch).mock.calls.find(([u, i]) => u === '/api/proyectos' && i?.method === 'POST')![1] as RequestInit).body;
    expect(JSON.parse(crear as string)).toEqual({ title: 'Pedidos de colaciones', rawIdea: 'Somos un casino de 300 personas.' });
    const orden = llamadas.filter((l) => l.startsWith('POST'));
    expect(orden).toEqual([
      'POST /api/proyectos',
      `POST /api/proyectos/${proyecto.id}/documentos`,
      // Con fuentes, el brief se escribe en segundo plano: A4 y A5 lo leen al llegar su etapa.
      `POST /api/proyectos/${proyecto.id}/fuentes/brief`,
      `POST /api/proyectos/${proyecto.id}/corridas`,
    ]);
  });
});
