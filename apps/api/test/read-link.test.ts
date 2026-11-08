import { describe, expect, it } from 'vitest';
import { esDireccionInterna, pistasDeEstilo, readLink } from '../src/links/read-link.js';

describe('lector de enlaces', () => {
  it.each([
    ['127.0.0.1', true],
    ['10.1.2.3', true],
    ['172.20.0.1', true],
    ['192.168.0.10', true],
    ['169.254.169.254', true],
    ['100.64.0.1', true],
    ['0.0.0.0', true],
    ['::1', true],
    ['fd12::1', true],
    ['fe80::1', true],
    ['::ffff:127.0.0.1', true],
    ['93.184.216.34', false],
    ['2606:4700::1111', false],
  ])('%s es interna: %s', (ip, interna) => {
    expect(esDireccionInterna(ip)).toBe(interna);
  });

  it('saca el color de tema, los colores más usados y las tipografías', () => {
    const pistas = pistasDeEstilo(`
      <meta name="theme-color" content="#123456">
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400&display=swap" rel="stylesheet">
      <style>h1 { color: #FF0000; font-family: 'Playfair Display', serif } p { color: #ff0000 }</style>`);
    expect(pistas).toEqual([
      'Color de tema declarado por la página: #123456.',
      'Colores más usados en su CSS: #ff0000.',
      'Tipografías declaradas: Playfair Display, DM Sans.',
    ]);
  });

  it('no sale a una IP literal interna, ni siquiera sin DNS', async () => {
    await expect(readLink('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/dirección interna/);
  });

  it('rechaza lo que no es una página', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } });
    await expect(
      readLink('https://ejemplo.cl/brief.pdf', { fetchImpl, lookup: async () => ['93.184.216.34'] }),
    ).rejects.toThrow(/súbelo como documento/);
  });

  it('usa el dominio como título si la página no tiene', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response('<p>Hola &amp; chao</p>', { status: 200, headers: { 'content-type': 'text/html' } });
    const pagina = await readLink('https://ejemplo.cl/', {
      fetchImpl,
      lookup: async () => ['93.184.216.34'],
    });
    expect(pagina).toMatchObject({ title: 'ejemplo.cl', text: 'Hola & chao' });
  });
});
