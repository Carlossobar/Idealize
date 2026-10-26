import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { FileText, FolderKanban, LayoutTemplate, LogOut, Menu, Settings, X } from 'lucide-react';
import { useAuthState } from '../auth/AuthContext';
import { ProjectListProvider, useProjectList } from '../projects/ProjectList';
import { Logo } from './Logo';
import { Avatar, StatusDot, STATUS_LABEL } from './ui';

/** Marco de las páginas con sesión: barra lateral con navegación, recientes y la persona. */
export function Layout() {
  const { user } = useAuthState();
  // Sin sesión (p. ej. la 404 pública) no hay proyectos que pedir.
  if (user === null) {
    return (
      <main className="contenido contenido-solo">
        <Outlet />
      </main>
    );
  }
  return (
    <ProjectListProvider>
      <Shell />
    </ProjectListProvider>
  );
}

const PROXIMAMENTE = [
  { label: 'Documentos', icon: FileText },
  { label: 'Plantillas', icon: LayoutTemplate },
  { label: 'Ajustes', icon: Settings },
];

function Shell() {
  const { user, logout } = useAuthState();
  const { items } = useProjectList();
  const location = useLocation();
  const [abierto, setAbierto] = useState(false);

  // Al navegar, el menú móvil se cierra.
  useEffect(() => setAbierto(false), [location.pathname]);

  return (
    <div className={abierto ? 'marco menu-abierto' : 'marco'}>
      <header className="barra-movil">
        <Link to="/" aria-label="Idealize, ir a mis proyectos">
          <Logo size={20} />
        </Link>
        <button type="button" className="boton-icono" aria-label={abierto ? 'Cerrar menú' : 'Abrir menú'} aria-expanded={abierto} onClick={() => setAbierto((a) => !a)}>
          {abierto ? <X size={20} /> : <Menu size={20} />}
        </button>
      </header>

      <aside className="lateral" aria-label="Navegación principal">
        <Link to="/" className="lateral-logo" aria-label="Idealize, ir a mis proyectos">
          <span className="solo-ancho">
            <Logo size={24} />
          </span>
          <span className="solo-riel">
            <Logo variant="mark" size={24} />
          </span>
        </Link>

        <nav className="lateral-nav">
          <NavLink to="/" end className={({ isActive }) => (isActive || location.pathname.startsWith('/proyectos') ? 'nav-item activo' : 'nav-item')}>
            <FolderKanban size={16} aria-hidden="true" />
            <span>Proyectos</span>
          </NavLink>
          {PROXIMAMENTE.map(({ label, icon: Icono }) => (
            <span key={label} className="nav-item deshabilitado" title="Próximamente" aria-disabled="true">
              <Icono size={16} aria-hidden="true" />
              <span>{label}</span>
            </span>
          ))}
        </nav>

        {items && items.length > 0 && (
          <section className="recientes" aria-labelledby="recientes-titulo">
            <h2 id="recientes-titulo" className="rotulo">
              Recientes
            </h2>
            <ul>
              {items.slice(0, 6).map(({ project, status }) => (
                <li key={project.id}>
                  <NavLink to={`/proyectos/${project.id}`} className={({ isActive }) => (isActive ? 'reciente activo' : 'reciente')} title={`${project.title} · ${STATUS_LABEL[status]}`}>
                    <StatusDot status={status} />
                    <span className="truncar">{project.title}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </section>
        )}

        {user && (
          <div className="lateral-pie">
            <Avatar name={user.displayName} size={32} />
            <span className="persona-datos">
              <strong className="truncar">{user.displayName}</strong>
              <small className="truncar">{user.email}</small>
            </span>
            <button type="button" className="boton-icono" onClick={logout} aria-label="Salir" title="Salir">
              <LogOut size={16} />
            </button>
          </div>
        )}
      </aside>
      <div className="velo" onClick={() => setAbierto(false)} aria-hidden="true" />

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
