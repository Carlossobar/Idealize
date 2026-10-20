import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api/client';
import { App } from './App';
import './styles.css';

const raiz = createRoot(document.getElementById('root')!);

// La configuración pública decide qué botones de inicio de sesión existen, así
// que se pide antes de montar nada.
api
  .config()
  .then((config) =>
    raiz.render(
      <StrictMode>
        <App config={config} />
      </StrictMode>,
    ),
  )
  .catch(() =>
    raiz.render(
      <div className="pagina-login">
        <section className="tarjeta login">
          <h1>Idealize</h1>
          <p role="alert" className="aviso aviso-error">
            No se pudo conectar con la API. Revisa que esté corriendo (pnpm dev).
          </p>
        </section>
      </div>,
    ),
  );
