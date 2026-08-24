import { MemorySaver, type BaseCheckpointSaver } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';

export interface CheckpointerOptions {
  /**
   * Cadena de conexión a Postgres. Si falta, se usa un checkpointer en memoria:
   * sirve para tests, pero **no** sobrevive al reinicio del proceso.
   */
  connectionString?: string | undefined;
}

/**
 * Crea el checkpointer del grafo. Con Postgres, cada `interrupt()` deja el
 * estado escrito en la base, que es lo que permite matar el proceso y reanudar
 * la corrida exactamente donde quedó.
 *
 * `setup()` crea las tablas del checkpointer si no existen y es idempotente,
 * así que se puede llamar en cada arranque.
 */
export async function createCheckpointer(
  options: CheckpointerOptions = {},
): Promise<BaseCheckpointSaver> {
  const connectionString = options.connectionString ?? process.env['DATABASE_URL'];

  if (!connectionString) {
    return new MemorySaver();
  }

  const saver = PostgresSaver.fromConnString(connectionString);
  await saver.setup();
  return saver;
}

export { MemorySaver, PostgresSaver };
