import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadAll } from './DocumentsPanel';

afterEach(() => vi.unstubAllGlobals());

describe('subida de documentos (ID-196)', () => {
  it('un archivo rechazado no detiene a los demás, y cada error dice cuál fue', async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const nombre = decodeURIComponent((init.headers as Record<string, string>)['x-file-name']!);
      return nombre === 'escaneo.pdf'
        ? new Response(JSON.stringify({ error: 'DOCUMENTO_INVALIDO', message: 'El PDF no tiene texto.' }), { status: 400 })
        : new Response(JSON.stringify({ id: 'x' }), { status: 201 });
    });
    vi.stubGlobal('fetch', fetch);

    const errores = await uploadAll('proyecto', [
      new File(['a'], 'brief.md'),
      new File(['b'], 'escaneo.pdf'),
      new File(['c'], 'requisitos.txt'),
    ]);

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(errores).toEqual(['escaneo.pdf: El PDF no tiene texto.']);
  });

  it('un archivo de más de 10 MB ni siquiera se envía', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const enorme = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'enorme.pdf');

    expect(await uploadAll('proyecto', [enorme])).toEqual(['enorme.pdf: pasa el máximo de 10 MB.']);
    expect(fetch).not.toHaveBeenCalled();
  });
});
