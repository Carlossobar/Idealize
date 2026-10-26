import { useEffect, useRef, useState } from 'react';
import { useAuth, useClerk } from '@clerk/react';
import { ApiError, api } from '../api/client';
import { useAuthState } from './AuthContext';

/**
 * Une la sesión de Clerk con la de Idealize (ID-195).
 *
 * Cuando Clerk dice que la persona entró —con passkey o por SSO—, se pide su
 * token y se canjea **una vez** en `POST /auth/clerk` por la sesión propia. El
 * token de Clerk vive alrededor de un minuto, así que no se guarda: lo que
 * queda es la sesión de Idealize, igual que con el login local.
 */
export function ClerkBridge() {
  const { isSignedIn, getToken } = useAuth();
  const clerk = useClerk();
  const { user, acceptSession, onLogout } = useAuthState();
  const [error, setError] = useState<string | null>(null);
  const canjeando = useRef(false);

  useEffect(() => onLogout(() => void clerk.signOut()), [clerk, onLogout]);

  useEffect(() => {
    if (!isSignedIn || user !== null || canjeando.current) return;
    canjeando.current = true;

    void (async () => {
      try {
        const token = await getToken();
        if (token === null) throw new Error('Clerk no entregó un token de sesión.');
        acceptSession(await api.clerkExchange(token));
        setError(null);
      } catch (cause) {
        setError(
          cause instanceof ApiError && cause.code === 'CUENTA_EXISTENTE'
            ? cause.message
            : 'No se pudo iniciar sesión con Clerk. Intenta de nuevo.',
        );
        await clerk.signOut();
      } finally {
        canjeando.current = false;
      }
    })();
  }, [isSignedIn, user, getToken, acceptSession, clerk]);

  // Vive en la raíz de la app y no en el login: tiene que seguir montado para
  // que "Salir" cierre también la sesión de Clerk. Si no, al volver al login
  // Clerk seguiría con sesión y el canje la abriría de nuevo sola.
  return error ? (
    <p role="alert" className="aviso aviso-error aviso-flotante">
      {error}
    </p>
  ) : null;
}
