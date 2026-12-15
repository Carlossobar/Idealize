/**
 * Avisos entre la vista de la API (en el hilo), la columna de especificación
 * y la caja del chat, que viven en ramas distintas del árbol de React.
 */
const VER_ENDPOINT = 'idealize:ver-endpoint';
const PREGUNTAR = 'idealize:preguntar';

/** Abre la ficha del endpoint en el hilo y la lleva a la vista. */
export function showEndpoint(id: string) {
  window.dispatchEvent(new CustomEvent<string>(VER_ENDPOINT, { detail: id }));
}

export function onShowEndpoint(fn: (id: string) => void): () => void {
  const escuchar = (e: Event) => fn((e as CustomEvent<string>).detail);
  window.addEventListener(VER_ENDPOINT, escuchar);
  return () => window.removeEventListener(VER_ENDPOINT, escuchar);
}

/** Deja una pregunta empezada en la caja del chat, para que la persona la termine. */
export function askCopilot(texto: string) {
  window.dispatchEvent(new CustomEvent<string>(PREGUNTAR, { detail: texto }));
}

export function onAskCopilot(fn: (texto: string) => void): () => void {
  const escuchar = (e: Event) => fn((e as CustomEvent<string>).detail);
  window.addEventListener(PREGUNTAR, escuchar);
  return () => window.removeEventListener(PREGUNTAR, escuchar);
}

const VER_COMPONENTE = 'idealize:ver-componente';

/** Abre la ficha de un componente de la arquitectura en el hilo. */
export function showComponent(id: string) {
  window.dispatchEvent(new CustomEvent<string>(VER_COMPONENTE, { detail: id }));
}

export function onShowComponent(fn: (id: string) => void): () => void {
  const escuchar = (e: Event) => fn((e as CustomEvent<string>).detail);
  window.addEventListener(VER_COMPONENTE, escuchar);
  return () => window.removeEventListener(VER_COMPONENTE, escuchar);
}
