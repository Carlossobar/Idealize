/**
 * Publica los agentes de Idealize en Foundry Agent Service (ADR 0004).
 *
 *   pnpm --filter @idealize/agents foundry:publish            # publica
 *   pnpm --filter @idealize/agents foundry:publish --dry-run  # solo muestra qué publicaría
 *
 * Lee IDEALIZE_FOUNDRY_PROJECT_ENDPOINT, los IDEALIZE_MODEL_<AGENTE> del router
 * y los IDEALIZE_FOUNDRY_DEPLOYMENT_<MODELO> si un despliegue no se llama
 * igual que el modelo. Se autentica con `az login` en local y con la identidad
 * administrada en Azure.
 *
 * Es idempotente: un agente cuya definición no cambió no recibe versión nueva.
 * Corre como paso del despliegue, después de aprovisionar el proyecto (ID-90).
 */
import {
  FoundryProjectClient,
  deploymentEnvVar,
  loadFoundryAgentsConfig,
  loadRouterConfig,
  publishFoundryAgent,
} from '@idealize/llm';
import type { ModelId } from '@idealize/schemas';
import { foundryAgentSpecs } from '../src/index.js';

const dryRun = process.argv.includes('--dry-run');

const deploymentFor = (model: ModelId) => process.env[deploymentEnvVar(model)] || model;
const specs = foundryAgentSpecs(loadRouterConfig(), deploymentFor);

if (dryRun) {
  for (const spec of specs) {
    const { model, reasoning, instructions } = spec.definition;
    console.log(
      `${spec.name.padEnd(26)} ${model.padEnd(20)} esfuerzo ${reasoning.effort.padEnd(6)} ${instructions.length} caracteres de instrucciones`,
    );
  }
  process.exit(0);
}

const { projectEndpoint } = loadFoundryAgentsConfig();
const client = new FoundryProjectClient(projectEndpoint);

for (const spec of specs) {
  const { name, version, action } = await publishFoundryAgent(client, spec);
  const etiqueta = { created: 'creado', updated: 'nueva versión', unchanged: 'sin cambios' }[
    action
  ];
  console.log(`${name.padEnd(26)} v${version.padEnd(4)} ${etiqueta}`);
}
