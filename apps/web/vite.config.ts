import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * La web lee el mismo `.env` de la raíz que la API. En desarrollo, `/api` se
 * reenvía a la API local: el navegador ve un solo origen, así que no hace
 * falta CORS ni cookies entre sitios. En producción lo mismo lo hace nginx
 * (ver Dockerfile).
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../..', '');
  const api = `http://localhost:${env['PORT'] || 3000}`;

  return {
    envDir: '../..',
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: api, rewrite: (ruta) => ruta.replace(/^\/api/, '') },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./vitest.setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
