import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import {
  addDocument,
  auditForProject,
  createPool,
  createProject,
  createUser,
  deleteDocument,
  documentTextsFor,
  listDocuments,
  loadMigrations,
  migrateUp,
} from '../src/index.js';

const DATABASE_URL = process.env['DATABASE_URL'];
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

describe.skipIf(!DATABASE_URL)('documentos del proyecto (ID-196)', () => {
  let pool: Pool;
  let usuario: string;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrateUp(pool, await loadMigrations(MIGRATIONS));
    usuario = (
      await createUser(pool, {
        email: `docs-${randomUUID().slice(0, 8)}@uai.cl`,
        displayName: 'Autora',
        passwordHash: 'scrypt$x$y',
      })
    ).id;
  });

  afterAll(async () => {
    await pool?.end();
  });

  const proyecto = async () =>
    (await createProject(pool, { title: 'P', rawIdea: 'Una idea', ownerId: usuario })).id;

  const subir = (projectId: string, nombre = 'brief.md', texto = '# Brief\nLo que duele hoy.') =>
    addDocument(pool, {
      projectId,
      name: nombre,
      mediaType: 'text/markdown',
      content: Buffer.from(texto),
      extractedText: texto,
      uploadedBy: usuario,
    });

  it('guarda el documento, lo lista sin contenido y deja rastro', async () => {
    const id = await proyecto();
    const doc = await subir(id);

    expect(doc).toMatchObject({
      name: 'brief.md',
      mediaType: 'text/markdown',
      uploadedBy: usuario,
    });
    expect(doc.textLength).toBe('# Brief\nLo que duele hoy.'.length);
    expect(await listDocuments(pool, id)).toEqual([doc]);
    expect(Object.keys(doc)).not.toContain('content');

    const acciones = (await auditForProject(pool, id)).map((e) => e.action);
    expect(acciones).toContain('document.added');
  });

  it('entrega los textos en el orden en que se subieron, para la corrida', async () => {
    const id = await proyecto();
    await subir(id, 'uno.md', 'Primero');
    await subir(id, 'dos.md', 'Segundo');
    expect(await documentTextsFor(pool, id)).toEqual([
      { name: 'uno.md', text: 'Primero' },
      { name: 'dos.md', text: 'Segundo' },
    ]);
  });

  it('no borra un documento desde otro proyecto', async () => {
    const id = await proyecto();
    const otro = await proyecto();
    const doc = await subir(id);

    expect(
      await deleteDocument(pool, { projectId: otro, documentId: doc.id, actorId: usuario }),
    ).toBe(false);
    expect(await listDocuments(pool, id)).toHaveLength(1);
    expect(
      await deleteDocument(pool, { projectId: id, documentId: doc.id, actorId: usuario }),
    ).toBe(true);
    expect(await listDocuments(pool, id)).toHaveLength(0);
  });

  it('la base rechaza un archivo de más de 10 MB', async () => {
    const id = await proyecto();
    await expect(
      addDocument(pool, {
        projectId: id,
        name: 'enorme.txt',
        mediaType: 'text/plain',
        content: Buffer.alloc(10 * 1024 * 1024 + 1, 'a'),
        extractedText: 'a',
        uploadedBy: usuario,
      }),
    ).rejects.toThrow();
  });
});
