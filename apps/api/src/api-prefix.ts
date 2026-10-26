/** Quita el prefijo `/api`: las rutas de la API no lo llevan. */
export function withoutApiPrefix(url: string): string {
  const sinPrefijo = url.replace(/^\/api(?=\/|\?|$)/, '');
  return sinPrefijo === '' || sinPrefijo.startsWith('?') ? `/${sinPrefijo}` : sinPrefijo;
}
