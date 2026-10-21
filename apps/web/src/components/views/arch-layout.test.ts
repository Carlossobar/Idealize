import { describe, expect, it } from 'vitest';
import { DEFAULT_ARCHITECTURE_CATALOG, type ArchitectureDecision } from '@idealize/schemas';
import {
  catalogEntry,
  fitScore,
  iconForComponent,
  layoutArchitecture,
  readComponents,
  readConnections,
  toDrawio,
  type ArchComponent,
} from './arch-layout';
import { arquitecturaRotacion } from './fixtures.test-helper';

const componente = (id: string, name: string, technology: string, zone: ArchComponent['zone']): ArchComponent => ({
  id,
  name,
  technology,
  zone,
  responsibility: `${name} hace lo suyo`,
});

const azure: ArchComponent[] = [
  componente('usuario', 'Usuario', 'web o móvil', 'externo'),
  componente('identidad', 'Identidad', 'Clerk · Entra ID', 'externo'),
  componente('web', 'Web', 'App Service', 'nube'),
  componente('vault', 'Key Vault', 'secretos', 'nube'),
  componente('api', 'API', 'Container App', 'computo'),
  componente('cola', 'Cola', 'Storage Queue', 'computo'),
  componente('worker', 'Worker', 'Apps Job', 'computo'),
  componente('db', 'PostgreSQL', 'Flexible Server', 'datos'),
  componente('claude', 'Claude', 'Microsoft Foundry', 'datos'),
];
const conexiones = [
  { from: 'usuario', to: 'web', label: 'HTTPS' },
  { from: 'web', to: 'api', label: '/api' },
  { from: 'identidad', to: 'api', label: 'JWT' },
  { from: 'api', to: 'cola', label: 'encola' },
  { from: 'cola', to: 'worker', label: 'consume' },
  { from: 'api', to: 'db', label: 'SQL' },
  { from: 'worker', to: 'claude', label: 'inferencia' },
  { from: 'worker', to: 'db', label: 'checkpoint' },
];

describe('fitScore', () => {
  it('es 100 con los mismos puntajes, 0 con los opuestos y 88 para la rotación de soporte', () => {
    const c = DEFAULT_ARCHITECTURE_CATALOG[0]!.scores;
    expect(fitScore(c, c)).toBe(100);
    expect(fitScore({ a: 1, b: 1 }, { a: 5, b: 5 })).toBe(0);
    const decision = arquitecturaRotacion();
    expect(fitScore(decision.projectScores, catalogEntry(decision.selectedId)!.scores)).toBe(88);
  });
});

describe('iconForComponent', () => {
  it('reconoce la tecnología por palabras clave', () => {
    expect(azure.map(iconForComponent)).toEqual([
      'persona',
      'escudo',
      'navegador',
      'llave-secreta',
      'servidor',
      'bandeja',
      'cpu',
      'base',
      'chispa',
    ]);
    expect(iconForComponent({ name: 'Frontend Web SPA', technology: 'React + TypeScript' })).toBe('navegador');
    expect(iconForComponent({ name: 'API Backend REST', technology: 'Node.js + Express' })).toBe('servidor');
    expect(iconForComponent({ name: 'Algo raro', technology: '' })).toBe('nube');
  });
});

describe('layoutArchitecture', () => {
  it('ubica las zonas sin superponer nodos y enruta todas las conexiones', () => {
    const layout = layoutArchitecture(azure, conexiones);
    expect(layout.zones.map((z) => z.zone)).toEqual(['externo', 'nube', 'computo']);
    const externo = layout.zones[0]!;
    for (const n of layout.nodes) {
      const dentro = n.x >= externo.x && n.x + n.width <= externo.x + externo.width;
      expect(dentro).toBe(n.component.zone === 'externo');
    }
    for (let i = 0; i < layout.nodes.length; i++)
      for (let j = i + 1; j < layout.nodes.length; j++) {
        const a = layout.nodes[i]!;
        const b = layout.nodes[j]!;
        expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
      }
    expect(layout.edges).toHaveLength(conexiones.length);
    for (const e of layout.edges)
      for (let i = 0; i < e.points.length - 1; i++) {
        const p = e.points[i]!;
        const q = e.points[i + 1]!;
        expect(p.x === q.x || p.y === q.y).toBe(true);
      }
  });

  it('lee a la defensiva un artefacto anterior, sin zonas ni conexiones', () => {
    const actual = arquitecturaRotacion();
    const antigua = {
      ...actual,
      components: actual.components.map(({ zone: _zona, ...resto }) => resto),
      connections: undefined,
    } as unknown as ArchitectureDecision;
    const componentes = readComponents(antigua);
    expect(componentes.every((c) => c.zone === 'nube')).toBe(true);
    expect(readConnections(antigua, componentes)).toEqual([]);
    const conBasura = {
      ...antigua,
      connections: [{ from: 'web-spa', to: 'no-existe' }, { from: 'web-spa', to: 'api-backend', label: 'HTTPS' }],
    } as unknown as ArchitectureDecision;
    expect(readConnections(conBasura, componentes)).toEqual([{ from: 'web-spa', to: 'api-backend', label: 'HTTPS' }]);
  });

  it('dibuja la rotación de soporte con sus zonas y flujos', () => {
    const decision = arquitecturaRotacion();
    const componentes = readComponents(decision);
    const layout = layoutArchitecture(componentes, readConnections(decision, componentes));
    expect(layout.nodes.map((n) => [n.component.id, n.icon])).toEqual([
      ['web-spa', 'navegador'],
      ['api-backend', 'servidor'],
      ['base-datos', 'base'],
      ['usuario', 'persona'],
    ]);
    expect(layout.edges.map((e) => e.connection.label)).toEqual(['HTTPS', '/api JSON', 'SQL']);
  });
});

describe('toDrawio', () => {
  it('genera un mxfile bien formado con zonas, nodos y aristas', () => {
    const conRaros = azure.map((c, i) => (i === 2 ? { ...c, name: 'Web & <Portal> "1"' } : c));
    const layout = layoutArchitecture(conRaros, conexiones);
    const xml = toDrawio(layout, 'Contenedores & más');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.nodeName).toBe('mxfile');
    const celdas = [...doc.getElementsByTagName('mxCell')];
    expect(celdas.filter((c) => c.getAttribute('vertex') === '1')).toHaveLength(layout.zones.length + layout.nodes.length);
    const aristas = celdas.filter((c) => c.getAttribute('edge') === '1');
    expect(aristas).toHaveLength(conexiones.length);
    expect(aristas[0]!.getAttribute('source')).toBe('n-usuario');
    expect(aristas[0]!.getAttribute('value')).toBe('HTTPS');
    expect(celdas.some((c) => c.getAttribute('value')?.includes('Web &amp; &lt;Portal&gt;'))).toBe(true);
  });
});
