import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Pool } from '@idealize/db';
import { createPool, loadMigrations, migrateUp } from '@idealize/db';
import type { SourceAssistants } from '@idealize/agents';
import type { SourceBriefInput } from '@idealize/schemas';
import { createApp } from '../src/index.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'packages',
  'db',
  'migrations',
);
const SECRET = 'un-secreto-de-pruebas-largo-de-mas-de-32-caracteres';

const PAGINA = `<!doctype html><html><head>
  <title>Guía de marca del casino</title>
  <meta name="description" content="Colores y tipografías de la marca">
  <meta name="theme-color" content="#0F766E">
  <style>body { font-family: "Inter", sans-serif; color: #111827 } .boton { background: #0f766e }</style>
  <script>robar()</script>
</head><body><h1>Marca</h1><p>Usamos verde azulado y mucho blanco.</p></body></html>`;

/** Respuestas falsas por URL: la API nunca sale a la red en estos tests. */
const paginas: Record<string, { status: number; body: string; headers?: Record<string, string> }> = {
  'https://marca.example/': { status: 200, body: PAGINA },
  'https://corto.example/': { status: 301, body: '', headers: { location: 'http://10.0.0.5/admin' } },
  'https://privada.example/': { status: 200, body: PAGINA },
};
const fetchFalso: typeof fetch = async (entrada) => {
  const pagina = paginas[String(entrada)];
  if (!pagina) throw new Error('sin red');
  return new Response(pagina.body || null, {
    status: pagina.status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...pagina.headers },
  });
};
const resolverFalso = async (host: string) => (host === 'privada.example' ? ['192.168.1.10'] : ['93.184.216.34']);

describe.skipIf(!DATABASE_URL)('fuentes del proyecto: enlaces, numeración y brief', () => {
  let pool: Pool;
  let app: Express;
  const briefs: SourceBriefInput[] = [];
  let titulador: 'ok' | 'falla' = 'ok';

  const asistentes: SourceAssistants = {
    suggestTitle: async (idea) => {
      if (titulador === 'falla') throw new Error('sin modelo');
      return `"Colaciones ${idea.length > 5 ? 'del casino' : ''}".`;
    },
    writeBrief: async (input) => {
      briefs.push(input);
      return {
        summary: 'Las fuentes describen la marca y el proceso actual.',
        definition: [{ text: 'El corte es a las 11:00.', sources: [1] }],
        architecture: [],
        visualStyle: [{ text: 'Verde azulado #0f766e e Inter.', sources: [2] }],
        visualTokens: {
          colors: [{ hex: '#0f766e', role: 'primario', sources: [2] }],
          fonts: [{ family: 'Inter', use: 'texto', sources: [2] }],
          shape: null,
          density: null,
        },
        tensions: [],
      };
    },
  };

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    app = createApp({
      pool,
      sessionSecret: SECRET,
      secureCookies: false,
      sources: { assistants: asistentes, readLinkDeps: { fetchImpl: fetchFalso, lookup: resolverFalso } },
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const registrar = async (nombre: string) => {
    const r = await request(app)
      .post('/auth/registro')
      .send({
        email: `${nombre}-${randomUUID().slice(0, 8)}@uai.cl`,
        displayName: nombre,
        password: 'contraseña-larga-1',
      });
    return { email: r.body.user.email as string, auth: `Bearer ${r.body.token}` };
  };

  const crear = (auth: string, cuerpo: Record<string, string>) =>
    request(app).post('/proyectos').set('Authorization', auth).send(cuerpo);

  describe('título del proyecto', () => {
    it('sin título, lo propone C2 y le quita comillas y punto final', async () => {
      const duena = await registrar('duena');
      titulador = 'ok';
      const r = await crear(duena.auth, { rawIdea: 'Pedidos de colaciones para 300 personas.' });
      expect(r.status).toBe(201);
      expect(r.body.title).toBe('Colaciones del casino');
    });

    it('si C2 falla, usa la primera frase de la idea', async () => {
      const duena = await registrar('duena');
      titulador = 'falla';
      const r = await crear(duena.auth, { rawIdea: 'Reservas de salas. Con calendario compartido.' });
      expect(r.status).toBe(201);
      expect(r.body.title).toBe('Reservas de salas');
    });

    it('un título explícito se respeta', async () => {
      const duena = await registrar('duena');
      const r = await crear(duena.auth, { title: 'Mi nombre', rawIdea: 'Una idea cualquiera' });
      expect(r.body.title).toBe('Mi nombre');
    });
  });

  describe('enlaces y brief', () => {
    const proyecto = async (auth: string) =>
      (await crear(auth, { title: 'P', rawIdea: 'Pedidos de colaciones del casino' })).body.id as string;

    it('lee la página, numera las fuentes y el brief las cita', async () => {
      const duena = await registrar('duena');
      const id = await proyecto(duena.auth);

      await request(app)
        .post(`/proyectos/${id}/documentos`)
        .set('Authorization', duena.auth)
        .set('X-File-Name', 'acta.md')
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from('El corte de pedidos es a las 11:00.'));

      const enlace = await request(app)
        .post(`/proyectos/${id}/enlaces`)
        .set('Authorization', duena.auth)
        .send({ url: 'marca.example' });
      expect(enlace.status).toBe(201);
      expect(enlace.body).toMatchObject({
        url: 'https://marca.example/',
        title: 'Guía de marca del casino',
        description: 'Colores y tipografías de la marca',
      });

      const antes = await request(app).get(`/proyectos/${id}/fuentes`).set('Authorization', duena.auth);
      expect(antes.body.sources.map((s: { n: number; kind: string }) => [s.n, s.kind])).toEqual([
        [1, 'document'],
        [2, 'link'],
      ]);
      expect(antes.body).toMatchObject({ brief: null, briefStale: true });

      const brief = await request(app)
        .post(`/proyectos/${id}/fuentes/brief`)
        .set('Authorization', duena.auth);
      expect(brief.status).toBe(201);
      expect(brief.body).toMatchObject({ version: 1, content: { visualStyle: [{ sources: [2] }] } });

      // S1 recibió el texto de la página con sus pistas de estilo, sin el script.
      const enviado = briefs.at(-1)!.sources[1]!;
      expect(enviado.text).toContain('Color de tema declarado por la página: #0F766E');
      expect(enviado.text).toContain('Tipografías declaradas: Inter');
      expect(enviado.text).toContain('Usamos verde azulado');
      expect(enviado.text).not.toContain('robar');

      const despues = await request(app).get(`/proyectos/${id}/fuentes`).set('Authorization', duena.auth);
      expect(despues.body.briefStale).toBe(false);

      await request(app)
        .delete(`/proyectos/${id}/enlaces/${enlace.body.id}`)
        .set('Authorization', duena.auth)
        .expect(204);
      const sinEnlace = await request(app).get(`/proyectos/${id}/fuentes`).set('Authorization', duena.auth);
      expect(sinEnlace.body.sources).toHaveLength(1);
      expect(sinEnlace.body.briefStale).toBe(true);
    });

    it('el mismo enlace dos veces es un duplicado', async () => {
      const duena = await registrar('duena');
      const id = await proyecto(duena.auth);
      const agregar = () =>
        request(app)
          .post(`/proyectos/${id}/enlaces`)
          .set('Authorization', duena.auth)
          .send({ url: 'https://marca.example/' });
      expect((await agregar()).status).toBe(201);
      expect((await agregar()).status).toBe(409);
    });

    it.each([
      ['una IP privada', 'https://privada.example/', /dirección interna/],
      ['una redirección a la red interna', 'https://corto.example/', /dirección interna/],
      ['un puerto no estándar', 'https://marca.example:8080/', /puertos web/],
      ['un sitio que no responde', 'https://caido.example/', /No se pudo abrir/],
    ])('rechaza %s', async (_caso, url, motivo) => {
      const duena = await registrar('duena');
      const id = await proyecto(duena.auth);
      const r = await request(app)
        .post(`/proyectos/${id}/enlaces`)
        .set('Authorization', duena.auth)
        .send({ url });
      expect(r.status).toBe(422);
      expect(r.body.message).toMatch(motivo);
    });

    it('sin fuentes no hay brief que escribir', async () => {
      const duena = await registrar('duena');
      const id = await proyecto(duena.auth);
      const r = await request(app).post(`/proyectos/${id}/fuentes/brief`).set('Authorization', duena.auth);
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('SIN_FUENTES');
    });

    it('un lector ve las fuentes pero no agrega enlaces ni pide el brief', async () => {
      const duena = await registrar('duena');
      const lector = await registrar('lector');
      const id = await proyecto(duena.auth);
      await request(app)
        .post(`/proyectos/${id}/miembros`)
        .set('Authorization', duena.auth)
        .send({ email: lector.email, role: 'viewer' });

      expect((await request(app).get(`/proyectos/${id}/fuentes`).set('Authorization', lector.auth)).status).toBe(200);
      expect(
        (
          await request(app)
            .post(`/proyectos/${id}/enlaces`)
            .set('Authorization', lector.auth)
            .send({ url: 'https://marca.example/' })
        ).status,
      ).toBe(403);
      expect(
        (await request(app).post(`/proyectos/${id}/fuentes/brief`).set('Authorization', lector.auth)).status,
      ).toBe(403);
    });
  });
});
