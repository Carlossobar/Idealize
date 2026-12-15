import { describe, expect, it } from 'vitest';
import {
  ApiSpec,
  ArchitectureDecision,
  DataModel,
  DiscoveryOutput,
  GeneratedDocuments,
  Slug,
  SqlIdentifier,
  UxSpec,
} from '../src/index.js';
import {
  NOW,
  validApiSpec,
  validArchitectureDecision,
  validDataModel,
  validDiscovery,
  validUxSpec,
} from './fixtures.js';

describe('Slug', () => {
  it.each(['agente', 'turno-de-soporte', 'a1'])('acepta %s', (value) => {
    expect(Slug.safeParse(value).success).toBe(true);
  });

  it.each(['Agente', 'turno_de_soporte', 'turno--doble', '-turno', 'turno-', ''])(
    'rechaza %s',
    (value) => {
      expect(Slug.safeParse(value).success).toBe(false);
    },
  );
});

describe('SqlIdentifier', () => {
  it.each(['agente', 'agente_id', 'turno2'])('acepta %s', (value) => {
    expect(SqlIdentifier.safeParse(value).success).toBe(true);
  });

  it.each(['Agente', 'agente-id', '2turnos', '_agente', ''])('rechaza %s', (value) => {
    expect(SqlIdentifier.safeParse(value).success).toBe(false);
  });

  it('no se confunde con Slug: cada uno rechaza la convención del otro', () => {
    expect(Slug.safeParse('agente_id').success).toBe(false);
    expect(SqlIdentifier.safeParse('agente-id').success).toBe(false);
  });
});

describe('DiscoveryOutput', () => {
  it('acepta la salida completa de A1', () => {
    expect(DiscoveryOutput.safeParse(validDiscovery).success).toBe(true);
  });

  it('rechaza un problema sin métricas de éxito', () => {
    const bad = { ...validDiscovery, problem: { ...validDiscovery.problem, successMetrics: [] } };
    expect(DiscoveryOutput.safeParse(bad).success).toBe(false);
  });

  it('rechaza un requisito sin criterios de aceptación', () => {
    const bad = {
      ...validDiscovery,
      requirements: [{ ...validDiscovery.requirements[0]!, acceptanceCriteria: [] }],
    };
    expect(DiscoveryOutput.safeParse(bad).success).toBe(false);
  });

  it('rechaza una prioridad fuera de MoSCoW', () => {
    const bad = {
      ...validDiscovery,
      requirements: [{ ...validDiscovery.requirements[0]!, priority: 'urgente' }],
    };
    expect(DiscoveryOutput.safeParse(bad).success).toBe(false);
  });

  it('rechaza una confianza fuera de [0,1]', () => {
    expect(DiscoveryOutput.safeParse({ ...validDiscovery, confidence: 1.4 }).success).toBe(false);
  });

  it('aplica los valores por defecto de las listas opcionales', () => {
    const minimal = {
      ...validDiscovery,
      businessRules: undefined,
      edgeCases: undefined,
    };
    const parsed = DiscoveryOutput.parse(minimal);
    expect(parsed.businessRules).toEqual([]);
    expect(parsed.edgeCases).toEqual([]);
  });
});

describe('DataModel', () => {
  it('acepta el modelo válido', () => {
    expect(DataModel.safeParse(validDataModel).success).toBe(true);
  });

  it('rechaza una entidad sin atributos', () => {
    const bad = {
      ...validDataModel,
      entities: [{ ...validDataModel.entities[0]!, attributes: [] }],
    };
    expect(DataModel.safeParse(bad).success).toBe(false);
  });

  it('rechaza una entidad sin clave primaria', () => {
    const bad = {
      ...validDataModel,
      entities: [{ ...validDataModel.entities[0]!, primaryKey: [] }],
    };
    expect(DataModel.safeParse(bad).success).toBe(false);
  });

  it('rechaza un tipo de atributo inventado', () => {
    const entity = validDataModel.entities[0]!;
    const bad = {
      ...validDataModel,
      entities: [
        {
          ...entity,
          attributes: [{ ...entity.attributes[0]!, type: 'money' }],
        },
      ],
    };
    expect(DataModel.safeParse(bad).success).toBe(false);
  });

  it('rechaza una cardinalidad desconocida', () => {
    const bad = {
      ...validDataModel,
      relationships: [{ ...validDataModel.relationships![0]!, cardinality: 'muchos-a-uno' }],
    };
    expect(DataModel.safeParse(bad).success).toBe(false);
  });

  it('rechaza un índice sin justificación', () => {
    const bad = {
      ...validDataModel,
      indexes: [{ ...validDataModel.indexes![0]!, rationale: '   ' }],
    };
    expect(DataModel.safeParse(bad).success).toBe(false);
  });
});

describe('ApiSpec', () => {
  it('acepta la especificación válida', () => {
    expect(ApiSpec.safeParse(validApiSpec).success).toBe(true);
  });

  it('rechaza una ruta que no empieza con /', () => {
    const bad = {
      ...validApiSpec,
      endpoints: [{ ...validApiSpec.endpoints[0]!, path: 'rotaciones/{id}' }],
    };
    expect(ApiSpec.safeParse(bad).success).toBe(false);
  });

  it('rechaza un método HTTP no soportado', () => {
    const bad = {
      ...validApiSpec,
      endpoints: [{ ...validApiSpec.endpoints[0]!, method: 'HEAD' }],
    };
    expect(ApiSpec.safeParse(bad).success).toBe(false);
  });

  it('rechaza un endpoint sin respuestas declaradas', () => {
    const bad = {
      ...validApiSpec,
      endpoints: [{ ...validApiSpec.endpoints[0]!, responses: [] }],
    };
    expect(ApiSpec.safeParse(bad).success).toBe(false);
  });

  it('rechaza un código de estado imposible', () => {
    const endpoint = validApiSpec.endpoints[0]!;
    const bad = {
      ...validApiSpec,
      endpoints: [
        { ...endpoint, responses: [{ status: 99, description: 'raro', bodyShape: null }] },
      ],
    };
    expect(ApiSpec.safeParse(bad).success).toBe(false);
  });
});

describe('UxSpec', () => {
  it('acepta la especificación válida', () => {
    expect(UxSpec.safeParse(validUxSpec).success).toBe(true);
  });

  it('rechaza una pantalla sin roles: la visibilidad debe ser explícita', () => {
    const bad = {
      ...validUxSpec,
      screens: [{ ...validUxSpec.screens[0]!, visibleToRoles: [] }],
    };
    expect(UxSpec.safeParse(bad).success).toBe(false);
  });

  it('rechaza un tipo de bloque fuera del vocabulario de wireframe', () => {
    const screen = validUxSpec.screens[0]!;
    const bad = {
      ...validUxSpec,
      screens: [
        { ...screen, blocks: [{ id: 'carrusel', kind: 'carrusel', label: 'Fotos', children: [] }] },
      ],
    };
    expect(UxSpec.safeParse(bad).success).toBe(false);
  });
});

describe('ArchitectureDecision', () => {
  it('acepta la decisión válida', () => {
    expect(ArchitectureDecision.safeParse(validArchitectureDecision).success).toBe(true);
  });

  it('rechaza una arquitectura fuera del catálogo de cinco', () => {
    const bad = { ...validArchitectureDecision, selectedId: 'event-driven' };
    expect(ArchitectureDecision.safeParse(bad).success).toBe(false);
  });

  it('rechaza una decisión que no descarta ninguna alternativa', () => {
    const bad = { ...validArchitectureDecision, rejected: [] };
    expect(ArchitectureDecision.safeParse(bad).success).toBe(false);
  });

  it('rechaza un puntaje fuera de la escala 1-5', () => {
    const bad = {
      ...validArchitectureDecision,
      projectScores: { ...validArchitectureDecision.projectScores, portabilidad: 9 },
    };
    expect(ArchitectureDecision.safeParse(bad).success).toBe(false);
  });

  it('rechaza puntajes con un criterio inventado', () => {
    const bad = {
      ...validArchitectureDecision,
      projectScores: { ...validArchitectureDecision.projectScores, 'moda-actual': 5 },
    };
    expect(ArchitectureDecision.safeParse(bad).success).toBe(false);
  });
});

describe('GeneratedDocuments', () => {
  const doc = (kind: 'especificacion-producto' | 'arquitectura' | 'diseno') => ({
    kind,
    fileName: `${kind}.md`,
    markdown: '# Documento\n'.padEnd(600, 'contenido suficiente para ser autocontenido. '),
    generatedAt: NOW,
    coversStages: ['problem-definition'],
    danglingReferences: [],
  });

  it('acepta los tres documentos, con design.md', () => {
    const result = GeneratedDocuments.safeParse({
      documents: [doc('especificacion-producto'), doc('arquitectura'), doc('diseno')],
    });
    expect(result.success).toBe(true);
  });

  it('sigue leyendo las entregas aprobadas antes de design.md, de dos documentos', () => {
    const result = GeneratedDocuments.safeParse({
      documents: [doc('especificacion-producto'), doc('arquitectura')],
    });
    expect(result.success).toBe(true);
  });

  it('rechaza una entrega con un solo documento', () => {
    expect(
      GeneratedDocuments.safeParse({ documents: [doc('especificacion-producto')] }).success,
    ).toBe(false);
  });

  it('rechaza un documento demasiado corto para ser autocontenido', () => {
    const short = { ...doc('arquitectura'), markdown: '# Arquitectura\nUsa contenedores.' };
    expect(
      GeneratedDocuments.safeParse({ documents: [doc('especificacion-producto'), short] }).success,
    ).toBe(false);
  });
});
