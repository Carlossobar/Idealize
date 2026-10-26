import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import JSZip from 'jszip';
import type { Express } from 'express';
import type { Pool } from '@idealize/db';
import { createPool, documentTextsFor, loadMigrations, migrateUp } from '@idealize/db';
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

/** PDF mínimo válido, con el texto dado en su única página (o sin texto, como un escaneo). */
function pdf(texto: string | null): Buffer {
  const flujo = texto === null ? '' : `BT /F1 12 Tf 72 720 Td (${texto}) Tj ET`;
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${flujo.length} >>\nstream\n${flujo}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let salida = '%PDF-1.4\n';
  const offsets: number[] = [];
  objetos.forEach((cuerpo, i) => {
    offsets.push(salida.length);
    salida += `${i + 1} 0 obj\n${cuerpo}\nendobj\n`;
  });
  const xref = salida.length;
  salida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) salida += `${String(o).padStart(10, '0')} 00000 n \n`;
  salida += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(salida, 'latin1');
}

/** Un .docx de verdad: un zip con el XML mínimo que Word y mammoth entienden. */
async function docx(texto: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${texto}</w:t></w:r></w:p></w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe.skipIf(!DATABASE_URL)('documentos del proyecto (ID-196)', () => {
  let pool: Pool;
  let app: Express;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    app = createApp({ pool, sessionSecret: SECRET, secureCookies: false });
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
    return {
      id: r.body.user.id as string,
      email: r.body.user.email as string,
      auth: `Bearer ${r.body.token}`,
    };
  };

  const proyecto = async (auth: string) =>
    (
      await request(app)
        .post('/proyectos')
        .set('Authorization', auth)
        .send({ title: 'P', rawIdea: 'Una idea' })
    ).body.id as string;

  const subir = (id: string, auth: string, nombre: string, contenido: Buffer) =>
    request(app)
      .post(`/proyectos/${id}/documentos`)
      .set('Authorization', auth)
      .set('X-File-Name', encodeURIComponent(nombre))
      .set('Content-Type', 'application/octet-stream')
      .send(contenido);

  it.each([
    [
      'Markdown',
      'brief del cliente.md',
      async () => Buffer.from('# Brief\n\nEl casino pierde comida todos los días.'),
    ],
    [
      'texto plano',
      'notas.txt',
      async () => Buffer.from('El casino pierde comida todos los días.'),
    ],
    ['PDF', 'acta.pdf', async () => pdf('El casino pierde comida todos los dias.')],
    ['Word', 'requisitos.docx', () => docx('El casino pierde comida todos los días.')],
  ])('extrae el texto de un %s y lo deja para A1', async (_formato, nombre, archivo) => {
    const duena = await registrar('duena');
    const id = await proyecto(duena.auth);

    const r = await subir(id, duena.auth, nombre, await archivo());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: nombre, uploadedBy: duena.id });

    const [texto] = await documentTextsFor(pool, id);
    expect(texto!.text).toMatch(/casino pierde comida/);
  });

  it.each([
    [
      'un formato no soportado',
      'planilla.xlsx',
      Buffer.from('PK\u0003\u0004x'),
      /Formato no soportado/,
    ],
    ['un texto disfrazado de PDF', 'falso.pdf', Buffer.from('no soy un pdf'), /no es un PDF/],
    ['un PDF sin texto (un escaneo)', 'escaneo.pdf', pdf(null), /escaneo/],
    ['un archivo vacío', 'vacio.txt', Buffer.alloc(0), /vacío/],
  ])('rechaza %s con un motivo claro', async (_caso, nombre, contenido, motivo) => {
    const duena = await registrar('duena');
    const id = await proyecto(duena.auth);
    const r = await subir(id, duena.auth, nombre, contenido);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(motivo);
  });

  it('rechaza un archivo de más de 10 MB con 413', async () => {
    const duena = await registrar('duena');
    const id = await proyecto(duena.auth);
    const r = await subir(id, duena.auth, 'enorme.txt', Buffer.alloc(10 * 1024 * 1024 + 1, 'a'));
    expect(r.status).toBe(413);
  });

  it('un lector ve los documentos pero no sube; un ajeno no ve nada', async () => {
    const duena = await registrar('duena');
    const lector = await registrar('lector');
    const ajeno = await registrar('ajeno');
    const id = await proyecto(duena.auth);
    await request(app)
      .post(`/proyectos/${id}/miembros`)
      .set('Authorization', duena.auth)
      .send({ email: lector.email, role: 'viewer' });
    await subir(id, duena.auth, 'brief.md', Buffer.from('Contexto'));

    const lista = await request(app)
      .get(`/proyectos/${id}/documentos`)
      .set('Authorization', lector.auth);
    expect(lista.body.documents).toHaveLength(1);
    expect(JSON.stringify(lista.body)).not.toContain('Contexto');

    expect((await subir(id, lector.auth, 'otro.md', Buffer.from('x'))).status).toBe(403);
    expect(
      (await request(app).get(`/proyectos/${id}/documentos`).set('Authorization', ajeno.auth))
        .status,
    ).toBe(404);
    expect((await subir(id, ajeno.auth, 'otro.md', Buffer.from('x'))).status).toBe(404);
  });

  it('el editor borra un documento; un id ajeno o inválido da 404', async () => {
    const duena = await registrar('duena');
    const id = await proyecto(duena.auth);
    const doc = (await subir(id, duena.auth, 'brief.md', Buffer.from('Contexto'))).body;

    expect(
      (
        await request(app)
          .delete(`/proyectos/${id}/documentos/no-es-uuid`)
          .set('Authorization', duena.auth)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/proyectos/${id}/documentos/${randomUUID()}`)
          .set('Authorization', duena.auth)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/proyectos/${id}/documentos/${doc.id}`)
          .set('Authorization', duena.auth)
      ).status,
    ).toBe(204);
    expect(
      (await request(app).get(`/proyectos/${id}/documentos`).set('Authorization', duena.auth)).body
        .documents,
    ).toEqual([]);
  });

  it('el nombre no puede traer una ruta', async () => {
    const duena = await registrar('duena');
    const id = await proyecto(duena.auth);
    const r = await subir(id, duena.auth, '../../etc/brief.md', Buffer.from('Contexto'));
    expect(r.body.name).toBe('brief.md');
  });
});
