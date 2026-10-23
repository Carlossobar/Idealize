/**
 * Resume el registro de errores de los agentes, para aprender de ellos.
 *
 *   pnpm --filter @idealize/agents errores [archivo.jsonl ...]
 *
 * Sin argumentos lee IDEALIZE_AGENT_ERROR_LOG. Agrupa los errores por agente,
 * campo y mensaje, con los más frecuentes primero y ejemplos de lo que puso el
 * modelo: un patrón que se repite es una instrucción que falta en el prompt o
 * una restricción del contrato que el modelo no ve.
 */
import { readFile } from 'node:fs/promises';
import { summarizeAgentErrors, type AgentErrorEntry } from '@idealize/llm';

const archivos = process.argv.slice(2);
const porDefecto = process.env['IDEALIZE_AGENT_ERROR_LOG'];
if (archivos.length === 0 && porDefecto) archivos.push(porDefecto);
if (archivos.length === 0) {
  console.error('Indica un archivo JSONL o define IDEALIZE_AGENT_ERROR_LOG.');
  process.exit(1);
}

const entries: AgentErrorEntry[] = [];
for (const archivo of archivos) {
  const texto = await readFile(archivo, 'utf8');
  for (const linea of texto.split('\n')) {
    if (linea.trim() !== '') entries.push(JSON.parse(linea) as AgentErrorEntry);
  }
}

const corridas = new Set(entries.map((entry) => entry.runId)).size;
console.log(`${entries.length} errores en ${corridas} corrida(s).\n`);

for (const patron of summarizeAgentErrors(entries)) {
  console.log(
    `${String(patron.count).padStart(4)}  ${patron.agentId}  ${patron.kind}  ${patron.path}`,
  );
  console.log(`      ${patron.message}`);
  if (patron.examples.length > 0) console.log(`      p. ej. ${patron.examples.join(', ')}`);
}
