import { describe, expect, it } from 'vitest';
import {
  a1Discovery,
  a2DataModel,
  a3ApiDesigner,
  a4UxDesigner,
  a5Architect,
  a6DocWriter,
  a7UnitTests,
} from '../src/index.js';
import { GOLDEN, clone, fullState, stateWith } from './helpers.js';

const feedback = { attempt: 1, findings: [], answeredQuestions: [], rejectionNotes: [] };

/**
 * Los postchecks solo valen si atrapan errores reales. Cada caso parte del
 * golden, introduce una incoherencia concreta y comprueba que se detecte.
 */

describe('A1 — postchecks', () => {
  const input = a1Discovery.buildInput(stateWith(), feedback);
  const base = () => a1Discovery.contract.output.parse(clone(GOLDEN.a1[0]!.output));

  it('detecta una persona principal que no existe', () => {
    const output = base();
    output.targetUsers.primaryPersonaId = 'gerente-general';
    expect(a1Discovery.postcheck(output, input).join(' ')).toContain('gerente-general');
  });

  it('detecta un paso del recorrido con un actor inexistente', () => {
    const output = base();
    output.mvpScope.primaryJourney[0]!.actorPersonaId = 'fantasma';
    expect(a1Discovery.postcheck(output, input).join(' ')).toContain('fantasma');
  });

  it('detecta un requisito que cita una persona inexistente', () => {
    const output = base();
    output.requirements[0]!.personaIds = ['nadie'];
    expect(a1Discovery.postcheck(output, input).join(' ')).toContain('nadie');
  });

  it('detecta una regla que cita un requisito inexistente', () => {
    const output = base();
    output.businessRules[0]!.relatedRefs = [{ kind: 'requirement', id: 'requisito-inventado' }];
    expect(a1Discovery.postcheck(output, input).join(' ')).toContain('requisito-inventado');
  });

  it('detecta un recorrido con la numeración rota', () => {
    const output = base();
    output.mvpScope.primaryJourney[1]!.order = 7;
    expect(a1Discovery.postcheck(output, input).join(' ')).toMatch(/numerado/);
  });

  it('detecta un MVP sin ningún requisito obligatorio', () => {
    const output = base();
    for (const requirement of output.requirements) requirement.priority = 'could';
    expect(a1Discovery.postcheck(output, input).join(' ')).toMatch(/must/);
  });

  it('detecta un supuesto que no se puede confirmar ni contradecir', () => {
    const output = base();
    output.mvpScope.assumptions.push('Manejo de zonas horarias');
    expect(a1Discovery.postcheck(output, input).join(' ')).toContain('Manejo de zonas horarias');
  });
});

describe('A2 — postchecks', () => {
  const input = a2DataModel.buildInput(stateWith({ discovery: GOLDEN.a1[0].output }), feedback);
  const base = () => a2DataModel.contract.output.parse(clone(GOLDEN.a2));

  it('detecta una clave primaria sobre un atributo inexistente', () => {
    const output = base();
    output.entities[0]!.primaryKey = ['codigo-interno'];
    expect(a2DataModel.postcheck(output, input).join(' ')).toContain('codigo-interno');
  });

  it('detecta una relación hacia una entidad inexistente', () => {
    const output = base();
    output.relationships[0]!.toEntityId = 'departamento';
    expect(a2DataModel.postcheck(output, input).join(' ')).toContain('departamento');
  });

  it('detecta una relación N:M sin tabla puente', () => {
    const output = base();
    const nm = output.relationships.find((r) => r.cardinality === 'N:M')!;
    nm.joinTableName = null;
    expect(a2DataModel.postcheck(output, input).join(' ')).toMatch(/tabla puente/);
  });

  it('detecta una clave foránea que la entidad origen no declara', () => {
    const output = base();
    output.relationships[0]!.foreignKeyAttributeId = 'columna-fantasma';
    expect(a2DataModel.postcheck(output, input).join(' ')).toContain('columna-fantasma');
  });

  it('detecta un índice sobre un atributo inexistente', () => {
    const output = base();
    output.indexes[0]!.attributeIds = ['no-existe'];
    expect(a2DataModel.postcheck(output, input).join(' ')).toContain('no-existe');
  });

  it('detecta un enum sin valores permitidos', () => {
    const output = base();
    const rotacion = output.entities.find((e) => e.id === 'rotacion')!;
    rotacion.attributes.find((a) => a.type === 'enum')!.enumValues = [];
    expect(a2DataModel.postcheck(output, input).join(' ')).toMatch(/no declara valores/);
  });

  it('detecta dos entidades que apuntan a la misma tabla', () => {
    const output = base();
    output.entities[1]!.tableName = output.entities[0]!.tableName;
    expect(a2DataModel.postcheck(output, input).join(' ')).toMatch(/repetido/);
  });
});

describe('A3 — postchecks', () => {
  const input = a3ApiDesigner.buildInput(
    stateWith({ discovery: GOLDEN.a1[0].output, dataModel: GOLDEN.a2 }),
    feedback,
  );
  const base = () => a3ApiDesigner.contract.output.parse(clone(GOLDEN.a3));

  it('detecta un endpoint que toca una entidad que el modelo no declara', () => {
    const output = base();
    output.endpoints[0]!.touchesEntityIds = ['notificacion'];
    expect(a3ApiDesigner.postcheck(output, input).join(' ')).toContain('notificacion');
  });

  it('detecta un rol que ninguna persona declara', () => {
    const output = base();
    output.endpoints[0]!.allowedRoles = ['supervisor'];
    expect(a3ApiDesigner.postcheck(output, input).join(' ')).toContain('supervisor');
  });

  it('detecta un parámetro de ruta que no está declarado', () => {
    const output = base();
    const conRuta = output.endpoints.find((e) => e.path.includes('{'))!;
    conRuta.params = conRuta.params.filter((p) => p.in !== 'path');
    expect(a3ApiDesigner.postcheck(output, input).join(' ')).toMatch(
      /no lo declara como parámetro/,
    );
  });

  it('detecta un endpoint que solo declara el camino feliz', () => {
    const output = base();
    output.endpoints[0]!.responses = [{ status: 200, description: 'OK', bodyShape: null }];
    expect(a3ApiDesigner.postcheck(output, input).join(' ')).toMatch(/error de cliente/);
  });

  it('detecta un endpoint con roles pero sin regla de autorización', () => {
    const output = base();
    output.endpoints[0]!.authorizationRule = null;
    expect(a3ApiDesigner.postcheck(output, input).join(' ')).toMatch(
      /tener sesión no es autorización/,
    );
  });

  it('detecta dos endpoints con el mismo método y ruta', () => {
    const output = base();
    output.endpoints[1]!.method = output.endpoints[0]!.method;
    output.endpoints[1]!.path = output.endpoints[0]!.path;
    expect(a3ApiDesigner.postcheck(output, input).join(' ')).toMatch(/más de una vez/);
  });
});

describe('A4 — postchecks', () => {
  const input = a4UxDesigner.buildInput(fullState(), feedback);
  const base = () => a4UxDesigner.contract.output.parse(clone(GOLDEN.a4));

  it('detecta una pantalla que consume un endpoint inexistente', () => {
    const output = base();
    output.screens[0]!.consumesEndpointIds = ['exportar-pdf'];
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toContain('exportar-pdf');
  });

  it('detecta una pantalla que muestra una entidad inexistente', () => {
    const output = base();
    output.screens[0]!.showsEntityIds = ['factura'];
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toContain('factura');
  });

  it('detecta un rol de visibilidad que no existe', () => {
    const output = base();
    output.screens[0]!.visibleToRoles = ['auditor'];
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toContain('auditor');
  });

  it('detecta una pantalla de entrada que no existe', () => {
    const output = base();
    output.entryScreenId = 'inicio';
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toContain('inicio');
  });

  it('detecta una arista hacia una pantalla inexistente', () => {
    const output = base();
    output.navigation[0]!.toScreenId = 'ajustes';
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toContain('ajustes');
  });

  it('detecta una pantalla inalcanzable desde la de entrada', () => {
    const output = base();
    output.navigation = output.navigation.filter(
      (edge) => edge.toScreenId !== 'nueva-rotacion' && edge.fromScreenId !== 'nueva-rotacion',
    );
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toMatch(/no es alcanzable/);
  });

  it('detecta un bloque que anida un bloque inexistente', () => {
    const output = base();
    output.screens[0]!.blocks[0]!.children = ['bloque-inventado'];
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toContain('bloque-inventado');
  });

  it('el golden trae un sistema visual que cumple AA', () => {
    expect(a4UxDesigner.postcheck(base(), input)).toEqual([]);
  });

  it('exige sistema visual', () => {
    const output = base();
    output.visualSystem = null;
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toMatch(/Falta visualSystem/);
  });

  it('rechaza una paleta sin contraste AA', () => {
    const output = base();
    output.visualSystem!.palette.muted.hex = '#c0c0c0';
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toMatch(/Texto secundario sobre superficie/);
  });

  it('no acepta un color atribuido a una fuente que no lo tiene', () => {
    const conTokens = {
      ...input,
      visualTokens: { colors: [{ hex: '#3d348b', role: 'primario' as const, sources: [1] }], fonts: [], shape: null, density: null },
    };
    const output = base();
    output.visualSystem!.palette.primary.fromSource = 1;
    expect(a4UxDesigner.postcheck(output, conTokens)).toEqual([]);
    output.visualSystem!.palette.accent.fromSource = 1;
    expect(a4UxDesigner.postcheck(output, conTokens).join(' ')).toMatch(/accent .* fuente \[1\]/);
  });

  it('exige un concepto y un patrón por pantalla', () => {
    const output = base();
    output.visualSystem!.concept = '';
    output.screens[0]!.pattern = null;
    const problemas = a4UxDesigner.postcheck(output, input).join(' ');
    expect(problemas).toMatch(/Falta concept/);
    expect(problemas).toMatch(/no eligen su pattern: calendario-de-turnos/);
  });

  it('un bloque de fichas o de métricas trae su contenido', () => {
    const output = base();
    output.screens[2]!.blocks.find((b) => b.kind === 'metricas')!.metrics = [];
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toMatch(/métricas pero no trae metrics/);
  });

  it('un botón que lleva a otra pantalla necesita su arista de navegación', () => {
    const output = base();
    output.screens[1]!.blocks.find((b) => b.id === 'boton-crear')!.navigatesTo = 'calendario-de-turnos';
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toMatch(/falta esa arista/);
  });

  it('las filas de una tabla tienen tantas celdas como columnas', () => {
    const output = base();
    output.screens[0]!.blocks.find((b) => b.id === 'tabla-de-turnos')!.rows[0]!.pop();
    expect(a4UxDesigner.postcheck(output, input).join(' ')).toMatch(/número de celdas/);
  });
});

describe('A5 — postchecks', () => {
  const input = a5Architect.buildInput(fullState(), feedback);
  const base = () => a5Architect.contract.output.parse(clone(GOLDEN.a5));

  it('detecta una versión de catálogo que no coincide con la entrada', () => {
    const output = base();
    output.catalogVersion = 99;
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/no coincide con la versión/);
  });

  it('detecta si la arquitectura seleccionada figura en las alternativas descartadas', () => {
    const output = base();
    output.rejected.push({
      id: output.selectedId,
      reason: 'Motivo contradictorio',
    });
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/no puede figurar en la lista/);
  });

  it('detecta alternativas descartadas duplicadas', () => {
    const output = base();
    output.rejected = [
      { id: 'microservicios', reason: 'Razón 1' },
      { id: 'microservicios', reason: 'Razón 2' },
    ];
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/duplicada/);
  });

  it('detecta una justificación que no menciona ambos ejes', () => {
    const output = base();
    output.rationale = 'Esta arquitectura es muy buena porque es rápida y moderna.';
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/ambos ejes/);
  });

  it('detecta componentes de despliegue duplicados', () => {
    const output = base();
    output.components = [
      { id: 'api', name: 'API 1', responsibility: 'Resp 1', technology: 'Node', zone: 'computo', why: 'x', runsOn: 'y' },
      { id: 'api', name: 'API 2', responsibility: 'Resp 2', technology: 'Node', zone: 'computo', why: 'x', runsOn: 'y' },
    ];
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/declarado más de una vez/);
  });

  it('el golden no tiene flujos colgantes', () => {
    expect(a5Architect.postcheck(base(), input)).toEqual([]);
  });

  it('detecta un flujo hacia un componente que no existe', () => {
    const output = base();
    output.connections.push({ from: 'api-backend', to: 'cola-inventada', label: 'encola' });
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/"cola-inventada", que no está declarado/);
  });

  it('detecta un flujo de un componente consigo mismo', () => {
    const output = base();
    output.connections.push({ from: 'api-backend', to: 'api-backend', label: 'bucle' });
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/consigo mismo/);
  });

  it('exige la frase simple y una nota por criterio', () => {
    const output = base();
    output.summary = '';
    output.needs = output.needs.filter((n) => n.criterion !== 'portabilidad');
    const problemas = a5Architect.postcheck(output, input).join(' ');
    expect(problemas).toMatch(/frase simple/);
    expect(problemas).toMatch(/needs\) para: portabilidad/);
  });

  it('exige por qué y dónde corre en los componentes propios, no en los externos', () => {
    const output = base();
    output.components.find((c) => c.id === 'api-backend')!.why = '';
    const problemas = a5Architect.postcheck(output, input).join(' ');
    expect(problemas).toMatch(/"api-backend" necesita por qué/);
    expect(problemas).not.toMatch(/"usuario" necesita/);
  });

  it('detecta un componente que no participa en ningún flujo', () => {
    const output = base();
    output.components.push({ id: 'cola', name: 'Cola', responsibility: 'Encola', technology: 'Redis', zone: 'datos', why: 'x', runsOn: 'y' });
    expect(a5Architect.postcheck(output, input).join(' ')).toMatch(/"cola" no participa/);
  });
});

describe('A6 — postchecks', () => {
  const input = a6DocWriter.buildInput(fullState(), feedback);
  const narrativa = () => a6DocWriter.contract.output.parse(clone(GOLDEN.a6));
  const base = () => a6DocWriter.assemble!(narrativa(), input);

  it('detecta si falta la estrategia de testing en especificacion-producto.md', () => {
    const output = base();
    const docSpec = output.documents.find((d) => d.kind === 'especificacion-producto')!;
    docSpec.markdown = docSpec.markdown.replace(/testing|pruebas|unitarias/gi, 'verificación genérica');
    expect(a6DocWriter.postcheck(output, input).join(' ')).toMatch(/estrategia de testing/);
  });

  it('detecta si no se generan exactamente tres documentos', () => {
    const output = base();
    output.documents = [output.documents[0]!, output.documents[1]!];
    expect(a6DocWriter.postcheck(output, input).join(' ')).toMatch(/exactamente 3 documentos/);
  });

  it('detecta referencias colgantes no resueltas', () => {
    const output = base();
    output.documents[0]!.danglingReferences = ['seccion-inexistente'];
    expect(a6DocWriter.postcheck(output, input).join(' ')).toMatch(/referencias colgantes/);
  });

  it('detecta un id inexistente citado por la narrativa', () => {
    const conIdInventado = narrativa();
    conIdInventado.testingStrategy.integration[0]!.refs = ['tabla-inexistente'];
    const output = a6DocWriter.assemble!(conIdInventado, input);
    expect(a6DocWriter.postcheck(output, input).join(' ')).toMatch(
      /referencias colgantes: tabla-inexistente/,
    );
  });

  it('detecta un nombre de archivo incorrecto para arquitectura', () => {
    const output = base();
    const docArch = output.documents.find((d) => d.kind === 'arquitectura')!;
    docArch.fileName = 'arch.md';
    expect(a6DocWriter.postcheck(output, input).join(' ')).toMatch(/debe ser "arquitectura.md"/);
  });
});

describe('A7 — postchecks', () => {
  const input = a7UnitTests.buildInput(fullState(), feedback);
  const base = () => a7UnitTests.contract.output.parse(clone(GOLDEN.a7));

  it('detecta un id inexistente en refs', () => {
    const output = base();
    output.cases[0]!.refs = ['tabla-inexistente'];
    expect(a7UnitTests.postcheck(output, input).join(' ')).toMatch(
      /"ut-001" cita "tabla-inexistente"/,
    );
  });

  it('detecta una regla de negocio citada como requisito', () => {
    const output = base();
    output.cases[0]!.requirementIds = ['sin-turnos-solapados'];
    expect(a7UnitTests.postcheck(output, input).join(' ')).toMatch(
      /sin-turnos-solapados \(citado como requisito por ut-001/,
    );
  });

  it('el schema rechaza dos casos con el mismo id', () => {
    const plan = clone(GOLDEN.a7);
    plan.cases[1]!.id = plan.cases[0]!.id;
    expect(a7UnitTests.contract.output.safeParse(plan).success).toBe(false);
  });

  it('A6 detecta un caso editado a mano en el gate con un id colgante', () => {
    const state = fullState();
    state.unitTests!.value.cases[0]!.refs = ['tabla-inexistente'];
    const entrada = a6DocWriter.buildInput(state, feedback);
    const output = a6DocWriter.assemble!(a6DocWriter.contract.output.parse(clone(GOLDEN.a6)), entrada);
    expect(a6DocWriter.postcheck(output, entrada).join(' ')).toMatch(
      /referencias colgantes: tabla-inexistente/,
    );
  });
});

describe('A6 — postchecks de design.md', () => {
  const input = a6DocWriter.buildInput(fullState(), feedback);
  const base = () => a6DocWriter.assemble!(a6DocWriter.contract.output.parse(clone(GOLDEN.a6)), input);

  it('detecta una pantalla aprobada que no llegó a design.md', () => {
    const output = base();
    const doc = output.documents.find((d) => d.kind === 'diseno')!;
    const ruta = GOLDEN.a4.screens[0]!.route;
    doc.markdown = doc.markdown.split(ruta).join('/otra');
    expect(a6DocWriter.postcheck(output, input).join(' ')).toMatch(/"design.md" no incluye la pantalla/);
  });

  it('detecta un color de la paleta que no llegó a design.md', () => {
    const output = base();
    const doc = output.documents.find((d) => d.kind === 'diseno')!;
    const hex = GOLDEN.a4.visualSystem.palette.primary.hex;
    doc.markdown = doc.markdown.split(hex).join('#000000');
    expect(a6DocWriter.postcheck(output, input).join(' ')).toMatch(/no incluye el color/);
  });
});
