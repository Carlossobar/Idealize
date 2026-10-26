import { ApiSpec, ArchitectureDecision, DataModel, DiscoveryOutput, UxSpec } from '@idealize/schemas';

/** Salidas del golden set de los agentes, validadas con su contrato: así los tests usan datos reales. */
const golden = import.meta.glob('../../../../../packages/agents/test/golden/*/*.output.json', {
  eager: true,
  import: 'default',
});

function leer(agente: string, caso: string): unknown {
  const entrada = Object.entries(golden).find(([ruta]) => ruta.endsWith(`/${agente}/${caso}.output.json`));
  if (!entrada) throw new Error(`No está el golden ${agente}/${caso}`);
  return structuredClone(entrada[1]);
}

export const dataModelColaciones = () => DataModel.parse(leer('a2', 'pedidos-colaciones'));
export const dataModelRotacion = () => DataModel.parse(leer('a2', 'rotacion-soporte'));
export const discoveryRotacion = () => DiscoveryOutput.parse(leer('a1', 'rotacion-soporte'));
export const apiRotacion = () => ApiSpec.parse(leer('a3', 'rotacion-soporte'));
export const uxRotacion = () => UxSpec.parse(leer('a4', 'rotacion-soporte'));
export const arquitecturaRotacion = () => ArchitectureDecision.parse(leer('a5', 'rotacion-soporte'));
export const todosLosModelos = () =>
  Object.keys(golden)
    .filter((r) => r.includes('/a2/'))
    .map((r) => DataModel.parse(structuredClone(golden[r])));
