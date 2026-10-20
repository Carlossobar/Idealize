import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { useAuthState } from '../auth/AuthContext';

/** Marco de las páginas con sesión: cabecera con la persona y el modo de los agentes. */
export function Layout() {
  const { user, logout, config } = useAuthState();

  return (
    <div className="marco">
      <header className="cabecera">
        <Link to="/" className="marca">
          Idealize
        </Link>
        {config.llm.mode === 'demo' && (
          <span className="etiqueta etiqueta-demo" title="Los agentes responden con el golden set">
            modo demo
          </span>
        )}
        <span className="espaciador" />
        {user && (
          <>
            <span className="quien">{user.displayName}</span>
            <button type="button" className="boton boton-secundario" onClick={logout}>
              Salir
            </button>
          </>
        )}
      </header>
      <main className="contenido">
        <Outlet />
      </main>
    </div>
  );
}

/**
 * Ruta protegida (ID-193). La autorización real está en la API —un proyecto
 * ajeno responde 404 aunque se adivine la URL—; esto solo evita mostrar
 * pantallas que sin sesión no pueden cargar nada.
 */
export function RequireSession() {
  const { user, loading } = useAuthState();
  const location = useLocation();

  if (loading) return <p className="cargando">Cargando…</p>;
  if (user === null) return <Navigate to="/entrar" replace state={{ desde: location.pathname }} />;
  return <Outlet />;
}
