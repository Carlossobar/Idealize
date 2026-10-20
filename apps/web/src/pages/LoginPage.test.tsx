import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { PublicConfig } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import { LoginPage } from './LoginPage';

const config = (auth: Partial<PublicConfig['auth']> = {}): PublicConfig => ({
  llm: { mode: 'demo' },
  demoIdeas: [],
  auth: { local: true, entraId: false, clerk: null, ...auth },
});

const montar = (c: PublicConfig) =>
  render(
    <AuthProvider config={c}>
      <MemoryRouter initialEntries={['/entrar']}>
        <LoginPage />
      </MemoryRouter>
    </AuthProvider>,
  );

afterEach(() => vi.unstubAllGlobals());

describe('login (ID-192)', () => {
  it('sin proveedores externos, solo la cuenta local', () => {
    montar(config());
    expect(screen.getByLabelText('Correo')).toBeInTheDocument();
    expect(screen.queryByText(/Entra ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Clerk/)).not.toBeInTheDocument();
  });

  it('con Entra ID configurado, el botón lleva al inicio del SSO en la API', () => {
    montar(config({ entraId: true }));
    expect(screen.getByRole('link', { name: 'Entrar con Microsoft Entra ID' })).toHaveAttribute('href', '/api/auth/entra-id');
  });

  it('muestra el mensaje de la API cuando las credenciales no sirven', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'SIN_IDENTIDAD', message: 'Correo o contraseña incorrectos.' }), { status: 401 }),
      ),
    );
    montar(config());

    await userEvent.type(screen.getByLabelText('Correo'), 'ana@uai.cl');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'mala');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.');
  });
});
