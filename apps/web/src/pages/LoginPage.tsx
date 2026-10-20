import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import { SignInButton } from '@clerk/react';
import { ApiError, api } from '../api/client';
import { useAuthState } from '../auth/AuthContext';

type Modo = 'entrar' | 'registro';

/**
 * Inicio de sesión (ID-192): cuenta local, y los proveedores que la API tenga
 * configurados. Un botón que llevara a un proveedor apagado terminaría en un
 * 503, así que solo se muestran los que `GET /config` declara.
 */
export function LoginPage() {
  const { user, config, login, register } = useAuthState();
  const location = useLocation();
  const [modo, setModo] = useState<Modo>('entrar');
  const [email, setEmail] = useState('');
  const [nombre, setNombre] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const destino = (location.state as { desde?: string } | null)?.desde ?? '/';
  if (user) return <Navigate to={destino} replace />;

  const enviar = async (evento: FormEvent) => {
    evento.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      if (modo === 'entrar') await login(email, password);
      else await register(email, nombre, password);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Algo falló. Intenta de nuevo.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="pagina-login">
      <section className="tarjeta login">
        <h1>Idealize</h1>
        <p className="bajada">De una idea informal a una especificación que otra IA puede construir.</p>

        <div className="pestanas" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={modo === 'entrar'}
            className={modo === 'entrar' ? 'pestana activa' : 'pestana'}
            onClick={() => setModo('entrar')}
          >
            Entrar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modo === 'registro'}
            className={modo === 'registro' ? 'pestana activa' : 'pestana'}
            onClick={() => setModo('registro')}
          >
            Crear cuenta
          </button>
        </div>

        <form onSubmit={enviar} className="formulario">
          <label>
            Correo
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </label>
          {modo === 'registro' && (
            <label>
              Nombre
              <input value={nombre} onChange={(e) => setNombre(e.target.value)} required autoComplete="name" />
            </label>
          )}
          <label>
            Contraseña
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={modo === 'registro' ? 12 : 1}
              autoComplete={modo === 'registro' ? 'new-password' : 'current-password'}
            />
          </label>
          {modo === 'registro' && <small className="ayuda">Al menos 12 caracteres.</small>}
          {error && (
            <p role="alert" className="aviso aviso-error">
              {error}
            </p>
          )}
          <button type="submit" className="boton" disabled={enviando}>
            {enviando ? 'Un momento…' : modo === 'entrar' ? 'Entrar' : 'Crear cuenta'}
          </button>
        </form>

        {(config.auth.clerk || config.auth.entraId) && <div className="separador">o</div>}

        {config.auth.clerk && (
          <SignInButton mode="modal">
            <button type="button" className="boton boton-secundario ancho">
              Entrar con passkey o SSO (Clerk)
            </button>
          </SignInButton>
        )}
        {config.auth.entraId && (
          <a className="boton boton-secundario ancho" href={api.entraIdUrl()}>
            Entrar con Microsoft Entra ID
          </a>
        )}
      </section>
    </div>
  );
}

/** Vuelta del SSO de Entra ID: la API redirige acá con el token en el fragmento. */
export function AuthCallbackPage() {
  const { user, adoptToken } = useAuthState();
  const [error, setError] = useState<string | null>(null);
  const [intentado, setIntentado] = useState(false);

  if (!intentado) {
    setIntentado(true);
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    // El token sale de la barra de direcciones apenas se lee.
    window.history.replaceState(null, '', window.location.pathname);
    if (token === null) setError('La vuelta del proveedor no trajo una sesión.');
    else adoptToken(token).catch(() => setError('La sesión del proveedor no es válida.'));
  }

  if (user) return <Navigate to="/" replace />;
  return (
    <div className="pagina-login">
      <section className="tarjeta login">
        {error ? (
          <>
            <p role="alert" className="aviso aviso-error">
              {error}
            </p>
            <a href="/entrar">Volver a intentar</a>
          </>
        ) : (
          <p className="cargando">Terminando el inicio de sesión…</p>
        )}
      </section>
    </div>
  );
}
