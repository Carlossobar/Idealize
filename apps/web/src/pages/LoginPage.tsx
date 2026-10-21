import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import { SignInButton } from '@clerk/react';
import { ApiError, api } from '../api/client';
import { useAuthState } from '../auth/AuthContext';
import { Check, Circle, CircleDot, KeyRound, Lock, Mail, User } from 'lucide-react';
import { Logo } from '../components/Logo';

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
      <BrandPanel />
      <section className="login-lado">
        <div className="login">
          <h1>{modo === 'entrar' ? 'Entrar' : 'Crear cuenta'}</h1>
          <p className="bajada">{modo === 'entrar' ? 'Continúa donde quedaste.' : 'Empieza a darle forma a tu primera idea.'}</p>

          {config.auth.clerk && (
            <SignInButton mode="modal">
              <button type="button" className="boton boton-negro ancho">
                <KeyRound size={16} aria-hidden="true" />
                Continuar con passkey o SSO
              </button>
            </SignInButton>
          )}
          {config.auth.entraId && (
            <a className="boton boton-secundario ancho" href={api.entraIdUrl()} aria-label="Entrar con Microsoft Entra ID">
              <MicrosoftLogo />
              Microsoft Entra ID
            </a>
          )}
          {(config.auth.clerk || config.auth.entraId) && (
            <div className="separador">
              <span>o con tu correo</span>
            </div>
          )}

          <form onSubmit={enviar} className="formulario">
            <label>
              Correo
              <span className="campo-icono">
                <Mail size={16} aria-hidden="true" />
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="tu@empresa.cl" />
              </span>
            </label>
            {modo === 'registro' && (
              <label>
                Nombre
                <span className="campo-icono">
                  <User size={16} aria-hidden="true" />
                  <input value={nombre} onChange={(e) => setNombre(e.target.value)} required autoComplete="name" />
                </span>
              </label>
            )}
            <label>
              Contraseña
              <span className="campo-icono">
                <Lock size={16} aria-hidden="true" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={modo === 'registro' ? 12 : 1}
                  autoComplete={modo === 'registro' ? 'new-password' : 'current-password'}
                />
              </span>
            </label>
            {modo === 'registro' && <small className="ayuda">Al menos 12 caracteres.</small>}
            {error && (
              <p role="alert" className="aviso aviso-error">
                {error}
              </p>
            )}
            <button type="submit" className="boton boton-suave ancho" disabled={enviando}>
              {enviando ? 'Un momento…' : modo === 'entrar' ? 'Entrar' : 'Crear cuenta'}
            </button>
          </form>

          <p className="login-cambio">
            {modo === 'entrar' ? '¿Primera vez?' : '¿Ya tienes cuenta?'}{' '}
            <button type="button" className="enlace" onClick={() => { setModo(modo === 'entrar' ? 'registro' : 'entrar'); setError(null); }}>
              {modo === 'entrar' ? 'Crear cuenta' : 'Entrar'}
            </button>
          </p>
        </div>
      </section>
    </div>
  );
}

const ETAPAS_MUESTRA = [
  { nombre: 'Problema', estado: 'aprobado' },
  { nombre: 'Modelo de datos', estado: 'aprobado' },
  { nombre: 'API', estado: 'esperando tu revisión' },
  { nombre: 'Frontend', estado: 'pendiente' },
] as const;

/** Panel de marca del login: qué hace Idealize, en una mirada. */
function BrandPanel() {
  return (
    <section className="marca-panel" aria-label="Idealize">
      <Logo tone="dark" size={26} />
      <div className="marca-cuerpo">
        <p className="marca-titular">De una idea en dos párrafos a una especificación que otra IA puede construir.</p>
        <p className="marca-bajada">Ocho etapas, agentes que preguntan lo que falta y tú decides en cada paso.</p>
        <ul className="marca-etapas" aria-hidden="true">
          {ETAPAS_MUESTRA.map((e) => (
            <li key={e.nombre} className={`marca-etapa marca-${e.estado.split(' ')[0]}`}>
              {e.estado === 'aprobado' ? <Check size={16} /> : e.estado === 'pendiente' ? <Circle size={16} /> : <CircleDot size={16} />}
              <span>{e.nombre}</span>
              <code>{e.estado}</code>
            </li>
          ))}
        </ul>
      </div>
      <p className="marca-pie">Proyecto semestral · Universidad Adolfo Ibáñez</p>
    </section>
  );
}

function MicrosoftLogo() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="0" y="0" width="7.5" height="7.5" fill="#F25022" />
      <rect x="8.5" y="0" width="7.5" height="7.5" fill="#7FBA00" />
      <rect x="0" y="8.5" width="7.5" height="7.5" fill="#00A4EF" />
      <rect x="8.5" y="8.5" width="7.5" height="7.5" fill="#FFB900" />
    </svg>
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
    <div className="pagina-error">
      <section className="tarjeta">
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
