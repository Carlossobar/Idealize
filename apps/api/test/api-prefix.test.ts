import { describe, expect, it } from 'vitest';
import { withoutApiPrefix } from '../src/api-prefix.js';

describe('prefijo /api en Vercel', () => {
  it('quita el prefijo y conserva la ruta y la consulta', () => {
    expect(withoutApiPrefix('/api/proyectos/abc/corridas')).toBe('/proyectos/abc/corridas');
    expect(withoutApiPrefix('/api/health')).toBe('/health');
    expect(withoutApiPrefix('/api?x=1')).toBe('/?x=1');
    expect(withoutApiPrefix('/api')).toBe('/');
  });

  it('no toca rutas que solo empiezan parecido', () => {
    expect(withoutApiPrefix('/apis/otra')).toBe('/apis/otra');
    expect(withoutApiPrefix('/proyectos')).toBe('/proyectos');
  });
});
