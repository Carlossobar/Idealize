import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { PlatformUser } from '@idealize/schemas';
import { ApiError, api, tokenStore, type PublicConfig, type Session } from '../api/client';

interface AuthState {
  config: PublicConfig;
  user: PlatformUser | null;
  /** `true` mientras se comprueba si el token guardado sigue valiendo. */
  loading: boolean;
  login(email: string, password: string): Promise<void>;
  register(email: string, displayName: string, password: string): Promise<void>;
  /** Para los inicios de sesión externos: Entra ID y Clerk entregan el token ya emitido. */
  adoptToken(token: string): Promise<void>;
  acceptSession(session: Session): void;
  logout(): void;
  /** Se registra el cierre de sesión de Clerk para que salir cierre las dos. */
  onLogout(callback: () => void): () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ config, children }: { config: PublicConfig; children: ReactNode }) {
  const [user, setUser] = useState<PlatformUser | null>(null);
  const [loading, setLoading] = useState(tokenStore.get() !== null);
  const [alSalir] = useState(() => new Set<() => void>());

  const acceptSession = useCallback((session: Session) => {
    tokenStore.set(session.token);
    setUser(session.user);
  }, []);

  const adoptToken = useCallback(async (token: string) => {
    tokenStore.set(token);
    try {
      setUser(await api.me());
    } catch (error) {
      tokenStore.clear();
      throw error;
    }
  }, []);

  // Al cargar, el token guardado puede haber expirado: se pregunta antes de
  // mostrar nada que dependa de la sesión.
  useEffect(() => {
    if (tokenStore.get() === null) return;
    api
      .me()
      .then(setUser)
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) tokenStore.clear();
      })
      .finally(() => setLoading(false));
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      config,
      user,
      loading,
      login: async (email, password) => acceptSession(await api.login({ email, password })),
      register: async (email, displayName, password) =>
        acceptSession(await api.register({ email, displayName, password })),
      adoptToken,
      acceptSession,
      logout: () => {
        tokenStore.clear();
        setUser(null);
        for (const callback of alSalir) callback();
      },
      onLogout: (callback) => {
        alSalir.add(callback);
        return () => alSalir.delete(callback);
      },
    }),
    [config, user, loading, acceptSession, adoptToken, alSalir],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthState(): AuthState {
  const estado = useContext(AuthContext);
  if (estado === null) throw new Error('useAuthState fuera de AuthProvider');
  return estado;
}
