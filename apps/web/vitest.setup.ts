import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// Node 26 trae su propio `localStorage` global, que sin --localstorage-file
// vale undefined, y Vitest no lo pisa con el de jsdom. En el navegador existe
// siempre; acá se suple con uno en memoria.
if (!globalThis.localStorage) {
  const datos = new Map<string, string>();
  const almacen: Storage = {
    getItem: (k) => datos.get(k) ?? null,
    setItem: (k, v) => void datos.set(k, String(v)),
    removeItem: (k) => void datos.delete(k),
    clear: () => datos.clear(),
    key: (i) => [...datos.keys()][i] ?? null,
    get length() {
      return datos.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: almacen });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});
