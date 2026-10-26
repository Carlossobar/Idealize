import { RouterProvider, createBrowserRouter } from 'react-router';
import { ClerkProvider } from '@clerk/react';
import type { PublicConfig } from './api/client';
import { AuthProvider } from './auth/AuthContext';
import { ClerkBridge } from './auth/ClerkBridge';
import { Layout, RequireSession } from './components/Layout';
import { AuthCallbackPage, LoginPage } from './pages/LoginPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ProjectPage } from './pages/ProjectPage';
import { NotFoundPage } from './pages/NotFoundPage';

const router = createBrowserRouter([
  { path: '/entrar', element: <LoginPage /> },
  { path: '/auth/vuelta', element: <AuthCallbackPage /> },
  {
    element: <Layout />,
    children: [
      {
        element: <RequireSession />,
        children: [
          { path: '/', element: <ProjectsPage /> },
          { path: '/proyectos/:proyectoId', element: <ProjectPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App({ config }: { config: PublicConfig }) {
  const app = (
    <AuthProvider config={config}>
      {config.auth.clerk && <ClerkBridge />}
      <RouterProvider router={router} />
    </AuthProvider>
  );

  // Clerk solo se carga si la API lo tiene configurado: sin clave publicable,
  // su script no tiene a qué instancia conectarse.
  return config.auth.clerk ? (
    <ClerkProvider publishableKey={config.auth.clerk.publishableKey} afterSignOutUrl="/entrar">
      {app}
    </ClerkProvider>
  ) : (
    app
  );
}
