import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MigrationError, checksumOf, loadMigrations, pairMigrationFiles } from '../src/index.js';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Contenido irrelevante: lo que se prueba acá es el emparejado, no el SQL. */
const contenido = (archivo: string) => `-- ${archivo}`;

describe('emparejado de migraciones', () => {
  it('empareja cada ida con su vuelta', () => {
    const migraciones = pairMigrationFiles(
      ['0001_plataforma.up.sql', '0001_plataforma.down.sql'],
      contenido,
    );
    expect(migraciones).toHaveLength(1);
    expect(migraciones[0]!.name).toBe('plataforma');
    expect(migraciones[0]!.down).toContain('down');
  });

  it('rechaza una migración sin reverso: no sería reversible', () => {
    expect(() => pairMigrationFiles(['0001_plataforma.up.sql'], contenido)).toThrow(
      /no tiene su archivo "down"/,
    );
  });

  it('rechaza una migración que solo tiene reverso', () => {
    expect(() => pairMigrationFiles(['0001_plataforma.down.sql'], contenido)).toThrow(
      /no tiene su archivo "up"/,
    );
  });

  it('rechaza dos migraciones con el mismo número', () => {
    expect(() =>
      pairMigrationFiles(
        [
          '0001_plataforma.up.sql',
          '0001_plataforma.down.sql',
          '0001_otra_cosa.up.sql',
          '0001_otra_cosa.down.sql',
        ],
        contenido,
      ),
    ).toThrow(/dos nombres distintos/);
  });

  it('rechaza un hueco en la numeración', () => {
    expect(() =>
      pairMigrationFiles(
        [
          '0001_plataforma.up.sql',
          '0001_plataforma.down.sql',
          '0003_tarde.up.sql',
          '0003_tarde.down.sql',
        ],
        contenido,
      ),
    ).toThrow(/Hueco en la numeración/);
  });

  it('rechaza un archivo .sql que no sigue el patrón', () => {
    expect(() => pairMigrationFiles(['plataforma.sql'], contenido)).toThrow(MigrationError);
  });

  it('ignora lo que no es .sql', () => {
    expect(
      pairMigrationFiles(
        ['0001_plataforma.up.sql', '0001_plataforma.down.sql', 'README.md'],
        contenido,
      ),
    ).toHaveLength(1);
  });

  it('ordena por versión aunque los archivos vengan al revés', () => {
    const archivos = [
      '0002_segunda.down.sql',
      '0002_segunda.up.sql',
      '0001_primera.down.sql',
      '0001_primera.up.sql',
    ];
    expect(pairMigrationFiles(archivos, contenido).map((m) => m.version)).toEqual([1, 2]);
  });

  it('el checksum cambia si el SQL cambia', () => {
    expect(checksumOf('CREATE TABLE a ()')).not.toBe(checksumOf('CREATE TABLE b ()'));
    expect(checksumOf('CREATE TABLE a ()')).toBe(checksumOf('CREATE TABLE a ()'));
  });
});

describe('migraciones del repositorio', () => {
  it('cargan y validan', async () => {
    const migraciones = await loadMigrations(MIGRATIONS);
    expect(migraciones.length).toBeGreaterThan(0);
    expect(migraciones[0]!.name).toBe('plataforma');
  });

  it('la primera crea las cinco tablas que pide la historia', async () => {
    const [primera] = await loadMigrations(MIGRATIONS);
    for (const tabla of ['users', 'projects', 'memberships', 'stage_approvals', 'audit_log']) {
      expect(primera!.up).toContain(`CREATE TABLE ${tabla}`);
      expect(primera!.down).toContain(`DROP TABLE IF EXISTS ${tabla}`);
    }
  });

  it('las entidades editables llevan version para el bloqueo optimista', async () => {
    const [primera] = await loadMigrations(MIGRATIONS);
    const versiones = primera!.up.match(/version\s+integer NOT NULL DEFAULT 1/g) ?? [];
    expect(versiones.length).toBe(2);
  });
});
