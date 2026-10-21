import { describe, expect, it } from 'vitest';
import {
  DATA_MODEL_RULES,
  DETERMINISTIC_RULES,
  checkDataModel,
  hasBlockingError,
  mergeVerdicts,
  newQuestions,
  projectGraph,
  runDeterministicRules,
  v1Consistency,
  v2BlockingGate,
} from '../src/index.js';
import type { ProjectGraph } from '../src/index.js';
import { GOLDEN, clone, fullState } from './helpers.js';

/**
 * ID-19: las reglas solo valen si atrapan contradicciones reales. Cada caso
 * parte del grafo completo del golden, rompe una referencia concreta entre dos
 * etapas y comprueba que la regla que le corresponde la vea.
 */

/** Grafo con las cuatro secciones pobladas desde el golden. */
function graph(): ProjectGraph {
  return projectGraph('frontend-design', fullState(), clone(GOLDEN.a4));
}

/**
 * Grafo con una mutación aplicada sobre una copia. La copia es profunda:
 * `fullState()` comparte los objetos del golden, y sin clonar, lo que rompe un
 * test se filtra a los que corren después.
 */
function roto(mutar: (g: ProjectGraph) => void): ProjectGraph {
  const g = structuredClone(graph());
  mutar(g);
  return g;
}

const codigos = (g: ProjectGraph) => runDeterministicRules(g).map((f) => f.code);

describe('reglas deterministas de V1', () => {
  it('el golden completo no tiene contradicciones que detengan la etapa', () => {
    const findings = runDeterministicRules(graph());
    const errores = findings.filter((f) => f.severity === 'error');
    expect(errores.map((f) => `${f.code}: ${f.message}`)).toEqual([]);
  });

  it('detecta un endpoint que toca una entidad inexistente', () => {
    const g = roto((g) => {
      g.apiSpec!.endpoints[0]!.touchesEntityIds = ['tabla-fantasma'];
    });
    expect(codigos(g)).toContain('ENDPOINT_SIN_ENTIDAD');
    expect(runDeterministicRules(g)[0]!.message).toContain('tabla-fantasma');
  });

  it('detecta un endpoint que autoriza un rol que ninguna persona tiene', () => {
    const g = roto((g) => {
      g.apiSpec!.endpoints[0]!.allowedRoles = ['gerente-general'];
    });
    expect(codigos(g)).toContain('ENDPOINT_SIN_ROL');
  });

  it('detecta un endpoint que restringe roles sin regla de autorización', () => {
    const g = roto((g) => {
      const endpoint = g.apiSpec!.endpoints.find((e) => e.allowedRoles.length > 0)!;
      endpoint.authorizationRule = null;
    });
    expect(codigos(g)).toContain('ENDPOINT_SIN_AUTORIZACION');
  });

  it('detecta una pantalla que consume un endpoint inexistente', () => {
    const g = roto((g) => {
      g.uxSpec!.screens[0]!.consumesEndpointIds = ['endpoint-inventado'];
    });
    expect(codigos(g)).toContain('PANTALLA_SIN_ENDPOINT');
  });

  it('detecta una pantalla que muestra una entidad inexistente', () => {
    const g = roto((g) => {
      g.uxSpec!.screens[0]!.showsEntityIds = ['entidad-inventada'];
    });
    expect(codigos(g)).toContain('PANTALLA_SIN_ENTIDAD');
  });

  it('detecta una pantalla visible para un rol que no existe', () => {
    const g = roto((g) => {
      g.uxSpec!.screens[0]!.visibleToRoles = ['auditor-externo'];
    });
    expect(codigos(g)).toContain('PANTALLA_SIN_ROL');
  });

  it('detecta que la interfaz muestra a un rol lo que la API le va a negar', () => {
    const g = roto((g) => {
      const screen = g.uxSpec!.screens.find((s) => s.consumesEndpointIds.length > 0)!;
      const endpoint = g.apiSpec!.endpoints.find((e) => e.id === screen.consumesEndpointIds[0])!;
      // El rol ve la pantalla; el endpoint que la surte no lo autoriza.
      endpoint.allowedRoles = endpoint.allowedRoles.filter(
        (role) => role !== screen.visibleToRoles[0],
      );
      if (endpoint.allowedRoles.length === 0) endpoint.allowedRoles = ['otro-rol-cualquiera'];
    });
    expect(codigos(g)).toContain('ROL_VE_LO_QUE_NO_PUEDE_PEDIR');
  });

  it('detecta una arista de navegación hacia una pantalla que no existe', () => {
    const g = roto((g) => {
      g.uxSpec!.navigation.push({
        fromScreenId: g.uxSpec!.entryScreenId,
        toScreenId: 'pantalla-fantasma',
        trigger: 'Hace clic en algo',
      });
    });
    expect(codigos(g)).toContain('NAVEGACION_SIN_PANTALLA');
  });

  it('detecta una pantalla de entrada inexistente', () => {
    const g = roto((g) => {
      g.uxSpec!.entryScreenId = 'no-existe';
    });
    expect(codigos(g)).toContain('NAVEGACION_SIN_PANTALLA');
  });

  it('detecta una relación con una clave foránea que la entidad no declara', () => {
    const g = roto((g) => {
      const relacion = g.dataModel!.relationships.find((r) => r.foreignKeyAttributeId !== null)!;
      relacion.foreignKeyAttributeId = 'columna-inventada';
    });
    expect(codigos(g)).toContain('RELACION_SIN_ENTIDAD');
  });

  it('detecta una regla de negocio que cita un requisito inexistente', () => {
    const g = roto((g) => {
      g.discovery!.businessRules[0]!.relatedRefs = [
        { kind: 'requirement', id: 'requisito-fantasma' },
      ];
    });
    expect(codigos(g)).toContain('REGLA_CITA_INEXISTENTE');
  });

  it('avisa de una entidad que ningún endpoint alcanza, sin detener la etapa', () => {
    const g = roto((g) => {
      for (const endpoint of g.apiSpec!.endpoints) {
        endpoint.touchesEntityIds = endpoint.touchesEntityIds.filter(
          (id) => id !== g.dataModel!.entities[0]!.id,
        );
      }
    });
    const findings = runDeterministicRules(g);
    const aviso = findings.find((f) => f.code === 'ENTIDAD_SIN_ENDPOINT');
    expect(aviso?.severity).toBe('warning');
    expect(hasBlockingError(findings.filter((f) => f.code === 'ENTIDAD_SIN_ENDPOINT'))).toBe(false);
  });

  it('avisa de una pantalla inalcanzable desde la entrada', () => {
    const g = roto((g) => {
      g.uxSpec!.navigation = [];
    });
    expect(codigos(g)).toContain('PANTALLA_INALCANZABLE');
  });

  it('no reporta nada de una etapa que todavía no llegó', () => {
    // Validando el modelo de datos, la API y las pantallas aún no existen.
    const g = projectGraph('data-model', fullState(), clone(GOLDEN.a2));
    const parcial: ProjectGraph = { ...g, apiSpec: null, uxSpec: null };
    for (const code of codigos(parcial)) {
      expect(code).not.toMatch(/PANTALLA|ENDPOINT/);
    }
  });

  it('ignora un candidato que no valida contra su schema y deja la sección aprobada', () => {
    const state = fullState();
    const g = projectGraph('api-design', state, { endpoints: 'no soy una API' });
    expect(g.apiSpec).toEqual(state.apiSpec!.value);
  });

  it('sustituye la sección de la etapa en curso por el candidato', () => {
    const candidato = clone(GOLDEN.a3) as { basePath: string };
    candidato.basePath = '/api/v2';
    const g = projectGraph('api-design', fullState(), candidato);
    expect(g.apiSpec!.basePath).toBe('/api/v2');
  });

  it('cada regla declara un código estable y único', () => {
    const codes = DETERMINISTIC_RULES.map((rule) => rule.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z][A-Z_]+$/);
  });

  it('el grueso de V1 es determinista: la mayoría de las reglas detienen la etapa', () => {
    // El DoD pide al menos 70% determinista. La proporción se mide sobre las
    // reglas que existen: catorce en código contra un único paso semántico.
    expect(DETERMINISTIC_RULES.length).toBeGreaterThanOrEqual(10);
    const conError = DETERMINISTIC_RULES.filter((rule) => rule.severity === 'error');
    expect(conError.length / DETERMINISTIC_RULES.length).toBeGreaterThanOrEqual(0.6);
  });
});

describe('reglas del modelo de datos (ID-115)', () => {
  /** Grafo validando la etapa de datos, con el modelo del golden ya mutado. */
  const conModelo = (mutar: (m: NonNullable<ProjectGraph['dataModel']>) => void) =>
    roto((g) => mutar(g.dataModel!));

  const entidad = (g: NonNullable<ProjectGraph['dataModel']>, id: string) =>
    g.entities.find((e) => e.id === id)!;
  const attr = (g: NonNullable<ProjectGraph['dataModel']>, e: string, a: string) =>
    entidad(g, e).attributes.find((x) => x.id === a)!;

  it('el modelo del golden no dispara ninguna', () => {
    const delModelo = new Set(DATA_MODEL_RULES.map((r) => r.code));
    expect(codigos(graph()).filter((c) => delModelo.has(c))).toEqual([]);
  });

  it.each([
    ['varchar sin largo', (m) => (attr(m, 'agente', 'nombre').typeParams = null)],
    ['varchar con largo no numérico', (m) => (attr(m, 'agente', 'nombre').typeParams = 'largo')],
    ['parámetros en un tipo que no los lleva', (m) => (attr(m, 'agente', 'id').typeParams = '36')],
    [
      'decimal sin precisión',
      (m) => {
        const a = attr(m, 'agente', 'nombre');
        a.type = 'decimal';
        a.typeParams = null;
      },
    ],
    [
      'decimal con escala mayor que la precisión',
      (m) => {
        const a = attr(m, 'agente', 'nombre');
        a.type = 'decimal';
        a.typeParams = '4,6';
      },
    ],
    [
      'array de un tipo inexistente',
      (m) => {
        const a = attr(m, 'agente', 'nombre');
        a.type = 'array';
        a.typeParams = 'float';
      },
    ],
    ['enum sin valores', (m) => (attr(m, 'rotacion', 'estado').enumValues = [])],
    [
      'valores de enum en un tipo que no es enum',
      (m) => (attr(m, 'agente', 'activo').enumValues = ['si']),
    ],
  ] satisfies [string, (m: NonNullable<ProjectGraph['dataModel']>) => void][])(
    'TIPO_INVALIDO detecta %s',
    (_caso, mutar) => {
      expect(codigos(conModelo(mutar))).toContain('TIPO_INVALIDO');
    },
  );

  it('PK_INVALIDA detecta una clave primaria nulable', () => {
    expect(codigos(conModelo((m) => (attr(m, 'agente', 'id').nullable = true)))).toContain(
      'PK_INVALIDA',
    );
  });

  it('PK_INVALIDA detecta una clave primaria sobre un atributo inexistente', () => {
    expect(codigos(conModelo((m) => (entidad(m, 'agente').primaryKey = ['rut'])))).toContain(
      'PK_INVALIDA',
    );
  });

  it('FK_TIPO_INCOMPATIBLE detecta una FK de otro tipo que la PK destino', () => {
    const hallazgos = runDeterministicRules(
      conModelo((m) => {
        const fk = attr(m, 'turno', 'agente-id');
        fk.type = 'varchar';
        fk.typeParams = '36';
      }),
    ).filter((f) => f.code === 'FK_TIPO_INCOMPATIBLE');
    expect(hallazgos).toHaveLength(1);
    expect(hallazgos[0]!.message).toContain('varchar(36)');
    expect(hallazgos[0]!.message).toContain('uuid');
  });

  it('RELACION_SIN_CLAVE detecta una N:M sin tabla puente', () => {
    const g = conModelo((m) => {
      m.relationships.find((r) => r.cardinality === 'N:M')!.joinTableName = null;
    });
    expect(codigos(g)).toContain('RELACION_SIN_CLAVE');
  });

  it('RELACION_SIN_CLAVE detecta una N:1 sin clave foránea', () => {
    const g = conModelo((m) => {
      m.relationships.find((r) => r.cardinality === 'N:1')!.foreignKeyAttributeId = null;
    });
    expect(codigos(g)).toContain('RELACION_SIN_CLAVE');
  });

  it('RELACION_SIN_CLAVE detecta una 1:N con la FK en el lado "uno"', () => {
    const g = conModelo((m) => {
      m.relationships.find((r) => r.cardinality === 'N:1')!.cardinality = '1:N';
    });
    expect(codigos(g)).toContain('RELACION_SIN_CLAVE');
  });

  it('FK_INCOHERENTE detecta un borrado set-null sobre una FK obligatoria', () => {
    const g = conModelo((m) => {
      const relacion = m.relationships.find((r) => r.onDelete === 'set-null')!;
      attr(m, relacion.fromEntityId, relacion.foreignKeyAttributeId!).nullable = false;
    });
    expect(codigos(g)).toContain('FK_INCOHERENTE');
  });

  it('FK_INCOHERENTE detecta una relación 1:1 cuya FK no es única', () => {
    const g = conModelo((m) => {
      m.relationships.find((r) => r.cardinality === 'N:1')!.cardinality = '1:1';
    });
    expect(codigos(g)).toContain('FK_INCOHERENTE');
  });

  it('INDICE_INVALIDO detecta un índice sobre una entidad inexistente', () => {
    expect(codigos(conModelo((m) => (m.indexes[0]!.entityId = 'sucursal')))).toContain(
      'INDICE_INVALIDO',
    );
  });

  it('NOMBRE_DUPLICADO detecta una tabla puente con el nombre de una entidad', () => {
    const g = conModelo((m) => {
      m.relationships.find((r) => r.cardinality === 'N:M')!.joinTableName = 'agente';
    });
    expect(codigos(g)).toContain('NOMBRE_DUPLICADO');
  });

  it('NOMBRE_DUPLICADO detecta dos columnas con el mismo nombre en una tabla', () => {
    const g = conModelo((m) => {
      attr(m, 'agente', 'correo').name = 'nombre';
    });
    expect(codigos(g)).toContain('NOMBRE_DUPLICADO');
  });

  it('todas detienen la etapa: un modelo con tipos rotos no se puede aprobar', () => {
    expect(DATA_MODEL_RULES.every((rule) => rule.severity === 'error')).toBe(true);
  });

  it('checkDataModel devuelve los mismos problemas que V1, en prosa', () => {
    const modelo = clone(GOLDEN.a2) as NonNullable<ProjectGraph['dataModel']>;
    attr(modelo, 'agente', 'nombre').typeParams = null;
    expect(checkDataModel(modelo)).toEqual([
      'El atributo "agente.nombre" es varchar sin largo máximo.',
    ]);
  });
});

describe('mergeVerdicts', () => {
  const error = {
    id: 'x-1',
    detectedBy: 'deterministic' as const,
    code: 'X',
    message: 'roto',
    severity: 'error' as const,
    refs: [],
    suggestedFix: null,
  };
  const aviso = { ...error, id: 'x-2', severity: 'warning' as const };

  it('sin hallazgos, pasa', () => {
    expect(mergeVerdicts([], null).passed).toBe(true);
  });

  it('un aviso no detiene la etapa', () => {
    const verdict = mergeVerdicts([aviso], null);
    expect(verdict.passed).toBe(true);
    expect(verdict.findings).toHaveLength(1);
  });

  it('un error determinista la detiene aunque el semántico apruebe', () => {
    const semantico = { passed: true, findings: [], openQuestions: [] };
    expect(mergeVerdicts([error], semantico).passed).toBe(false);
  });

  it('un error semántico la detiene aunque lo determinista pase', () => {
    const semantico = {
      passed: false,
      findings: [{ ...error, detectedBy: 'semantic' as const, code: 'SEMANTICO' }],
      openQuestions: [],
    };
    const verdict = mergeVerdicts([], semantico);
    expect(verdict.passed).toBe(false);
    expect(verdict.findings[0]!.detectedBy).toBe('semantic');
  });
});

/**
 * ID-20: lo que se puede probar sin LLM es el efecto de la clasificación —qué
 * preguntas llegan al estado y cuáles se descartan—. Que el modelo clasifique
 * bien se mide con la rúbrica de T4 (ID-23).
 */
describe('V2 — preguntas nuevas', () => {
  const pregunta = (id: string, severity: 'blocking' | 'deferrable') => ({
    id,
    stage: 'data-model' as const,
    question: '¿Varias organizaciones comparten la base?',
    severity,
    rationale: 'Cambia la clave primaria de todas las entidades',
    suggestedAnswers: ['Una', 'Varias'],
    fallbackAssumption: severity === 'deferrable' ? 'Se asume una sola' : null,
    answer: null as string | null,
    answeredBy: null,
    answeredAt: null,
  });

  it('ancla cada pregunta a la etapa que la produjo', () => {
    const nuevas = newQuestions([pregunta('multi-organizacion', 'blocking')], [], 'api-design');
    expect(nuevas[0]!.stage).toBe('api-design');
  });

  it('descarta una pregunta que el usuario ya respondió', () => {
    const respondida = { ...pregunta('multi-organizacion', 'blocking'), answer: 'Una sola' };
    const nuevas = newQuestions(
      [pregunta('multi-organizacion', 'blocking')],
      [respondida],
      'data-model',
    );
    expect(nuevas).toEqual([]);
  });

  it('mantiene una pregunta que sigue sin respuesta', () => {
    const pendiente = pregunta('multi-organizacion', 'blocking');
    expect(newQuestions([pendiente], [pendiente], 'data-model')).toHaveLength(1);
  });
});

describe('prompts de los validadores', () => {
  it('V1 recibe los hallazgos deterministas para no repetirlos', () => {
    const state = fullState();
    const findings = runDeterministicRules(graph());
    const input = v1Consistency.buildInput({
      stage: 'frontend-design',
      state,
      candidate: GOLDEN.a4,
      deterministicFindings: findings,
    });
    const contenido = v1Consistency.renderUserContent(input);
    expect(contenido).toContain('reglas deterministas ya encontraron');
    expect(contenido).toContain('frontend-design');
  });

  it('V2 le muestra al modelo las decisiones ya tomadas', () => {
    const state = fullState();
    state.openQuestions = [
      {
        id: 'multi-organizacion',
        stage: 'data-model',
        question: '¿Varias organizaciones comparten la base?',
        severity: 'blocking',
        rationale: 'Cambia la PK',
        suggestedAnswers: [],
        fallbackAssumption: null,
        answer: 'Una sola organización',
        answeredBy: null,
        answeredAt: null,
      },
    ];

    const input = v2BlockingGate.buildInput({
      stage: 'frontend-design',
      state,
      candidate: GOLDEN.a4,
      deterministicFindings: [],
    });
    expect(v2BlockingGate.renderUserContent(input)).toContain('Una sola organización');
  });

  it('los prefijos son lo bastante largos para que el prompt caching se active', () => {
    // La caché no se activa bajo ~1024 tokens, y no avisa cuando no lo hace.
    expect(v1Consistency.stablePrefix.length).toBeGreaterThan(3_000);
    expect(v2BlockingGate.stablePrefix.length).toBeGreaterThan(3_000);
  });
});
