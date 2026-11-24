import {
  DEFAULT_ARCHITECTURE_CATALOG,
  dataModelToMermaid,
  type ApiSpec,
  type ArchitectureDecision,
  type DataModel,
  type DiscoveryOutput,
  type DocumentNarrative,
  type OpenQuestion,
  type ProjectState,
  type UnitTestCase,
  type UnitTestPlan,
  type UxSpec,
} from '@idealize/schemas';

/**
 * Plantillas de los documentos finales (`design.md` vive en `a6-design.ts`).
 *
 * Todo lo que ya está en una sección aprobada se vuelca acá, tal cual y sin
 * pasar por un modelo: así nada se resume, se omite ni se reescribe con otro
 * id. A6 solo redacta lo que no está en ninguna sección (`DocumentNarrative`),
 * y estas funciones lo intercalan en su lugar.
 */

export interface ApprovedSections {
  title: string;
  discovery: DiscoveryOutput;
  dataModel: DataModel;
  apiSpec: ApiSpec;
  uxSpec: UxSpec;
  architecture: ArchitectureDecision;
  unitTests: UnitTestPlan;
  openQuestions: readonly OpenQuestion[];
}

/** Las secciones aprobadas del estado; A6 no corre sin todas ellas. */
export function approvedSections(state: ProjectState): ApprovedSections {
  const { discovery, dataModel, apiSpec, uxSpec, architecture, unitTests } = state;
  if (!discovery || !dataModel || !apiSpec || !uxSpec || !architecture || !unitTests) {
    throw new Error('Los documentos finales necesitan las seis secciones aprobadas.');
  }
  return {
    title: state.meta.title,
    discovery: discovery.value,
    dataModel: dataModel.value,
    apiSpec: apiSpec.value,
    uxSpec: uxSpec.value,
    architecture: architecture.value,
    unitTests: unitTests.value,
    openQuestions: state.openQuestions,
  };
}

/**
 * Ids que un paso de la narrativa puede citar. Lo que cite fuera de esta
 * lista es una referencia colgante.
 */
export function citableIds(
  sections: Pick<ApprovedSections, 'discovery' | 'dataModel' | 'apiSpec' | 'architecture'> & {
    uxSpec: UxSpec | null;
  },
): Set<string> {
  const { discovery, dataModel, apiSpec, uxSpec, architecture } = sections;
  return new Set([
    ...discovery.problem.successMetrics.map((metrica) => metrica.id),
    ...discovery.targetUsers.personas.map((persona) => persona.id),
    ...discovery.targetUsers.personas.map((persona) => persona.role),
    ...discovery.requirements.map((requisito) => requisito.id),
    ...discovery.businessRules.map((regla) => regla.id),
    ...discovery.edgeCases.map((caso) => caso.id),
    ...dataModel.entities.map((entidad) => entidad.id),
    ...dataModel.entities.flatMap((entidad) => entidad.attributes.map((atributo) => atributo.id)),
    ...dataModel.relationships.map((relacion) => relacion.id),
    ...dataModel.indexes.map((indice) => indice.id),
    ...apiSpec.endpoints.map((endpoint) => endpoint.id),
    ...(uxSpec?.screens.map((pantalla) => pantalla.id) ?? []),
    ...architecture.components.map((componente) => componente.id),
    architecture.selectedId,
  ]);
}

/**
 * Trazabilidad pertinente de los casos unitarios: cada caso debe anclar al menos
 * un requisito (`requirementIds`) o una regla de negocio (`businessRuleIds`) —no
 * ambos obligatorios— y cada id debe ser del tipo que declara. Devuelve un
 * problema por cada id que no cumple.
 */
export function unitTraceabilityIssues(
  casos: readonly UnitTestCase[],
  discovery: DiscoveryOutput,
): string[] {
  const requisitos = new Set(discovery.requirements.map((requisito) => requisito.id));
  const reglas = new Set(discovery.businessRules.map((regla) => regla.id));
  const problemas: string[] = [];
  for (const caso of casos) {
    for (const citado of caso.requirementIds) {
      if (!requisitos.has(citado)) {
        problemas.push(
          `${citado} (citado como requisito por ${caso.id}, pero no es un requisito aprobado)`,
        );
      }
    }
    for (const citado of caso.businessRuleIds) {
      if (!reglas.has(citado)) {
        problemas.push(
          `${citado} (citado como regla de negocio por ${caso.id}, pero no es una regla de negocio aprobada)`,
        );
      }
    }
  }
  return [...new Set(problemas)];
}

/**
 * Ids que citan la narrativa y los casos unitarios aprobados y que no existen
 * en las secciones aprobadas. Los casos ya pasaron por el postcheck de A7,
 * pero una persona pudo editarlos en su gate.
 */
export function danglingNarrativeRefs(
  narrative: DocumentNarrative,
  sections: ApprovedSections,
): string[] {
  const existentes = citableIds(sections);
  const simples = [
    ...narrative.implementationPlan,
    ...narrative.testingStrategy.integration,
    ...narrative.testingStrategy.e2e,
    ...narrative.testingStrategy.edgeCases,
  ];
  const unitarios = sections.unitTests.cases;
  const colgantes = [
    ...simples.flatMap((paso) => paso.refs),
    ...unitarios.flatMap((caso) => caso.refs),
  ].filter((id) => !existentes.has(id));
  return [...new Set([...colgantes, ...unitTraceabilityIssues(unitarios, sections.discovery)])];
}

// --- Markdown -----------------------------------------------------------------

/** Texto seguro dentro de una celda: sin saltos de línea ni barras que corten la tabla. */
function celda(texto: string): string {
  return texto.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

export function tabla(encabezados: string[], filas: string[][], vacio = '_Ninguno._'): string {
  if (filas.length === 0) return vacio;
  return [
    `| ${encabezados.join(' | ')} |`,
    `| ${encabezados.map(() => '---').join(' | ')} |`,
    ...filas.map((fila) => `| ${fila.map(celda).join(' | ')} |`),
  ].join('\n');
}

export function lista(items: readonly string[], vacio = '_Ninguno._'): string {
  return items.length === 0 ? vacio : items.map((item) => `- ${item}`).join('\n');
}

export const id = (valor: string) => `\`${valor}\``;
export const ids = (valores: readonly string[]) =>
  valores.length === 0 ? '—' : valores.map(id).join(', ');
const siNo = (valor: boolean) => (valor ? 'sí' : 'no');

type PasoSimple = DocumentNarrative['testingStrategy']['integration'][number];

function pasos(items: readonly PasoSimple[]): string {
  return lista(
    items.map((paso) =>
      paso.refs.length === 0 ? paso.description : `${paso.description} (${ids(paso.refs)})`,
    ),
  );
}

/**
 * Un caso unitario con todos sus campos: es la especificación desde la que la
 * IA implementadora escribe la prueba, así que no se resume nada.
 */
function casoUnitario(caso: UnitTestCase): string {
  const campos = [
    caso.requirementIds.length > 0 ? `**Requisitos:** ${ids(caso.requirementIds)}` : null,
    caso.businessRuleIds.length > 0 ? `**Reglas de negocio:** ${ids(caso.businessRuleIds)}` : null,
    `**Objetivo:** ${caso.target}`,
    `**Precondiciones:** ${caso.preconditions.join('; ')}`,
    `**Entradas:** ${caso.inputs.join('; ')}`,
    `**Resultado esperado:** ${caso.expectedResult}`,
    `**Casos negativos y límite:** ${caso.boundaryCases.join('; ')}`,
    caso.dependencies.length > 0 ? `**Dependencias:** ${caso.dependencies.join('; ')}` : null,
    caso.mocks.length > 0 ? `**Simular:** ${caso.mocks.join('; ')}` : null,
    `**Framework sugerido:** ${caso.suggestedFramework}`,
    caso.refs.length > 0 ? `**Otras referencias:** ${ids(caso.refs)}` : null,
  ].filter((campo): campo is string => campo !== null);

  return [`#### ${caso.title} (${id(caso.id)})`, '', caso.description, '', lista(campos)].join(
    '\n',
  );
}

export function unitTestsMarkdown(plan: UnitTestPlan): string {
  return plan.cases.map(casoUnitario).join('\n\n');
}

// --- especificacion-producto.md -----------------------------------------------

function problema({ problem }: DiscoveryOutput): string {
  return [
    '## 2. Problema',
    '',
    problem.statement,
    '',
    '### Contexto',
    '',
    problem.context,
    '',
    '### Cómo se resuelve hoy',
    '',
    lista(problem.currentWorkarounds),
    '',
    '### Métricas de éxito',
    '',
    tabla(
      ['Id', 'Métrica', 'Objetivo'],
      problem.successMetrics.map((metrica) => [id(metrica.id), metrica.metric, metrica.target]),
    ),
    '',
    '### Fuera de alcance',
    '',
    lista(problem.outOfScope),
  ].join('\n');
}

function usuarios({ targetUsers }: DiscoveryOutput): string {
  const personas = targetUsers.personas.map((persona) =>
    [
      `### ${persona.name} (${id(persona.id)})`,
      '',
      `- **Rol en el sistema:** ${id(persona.role)}`,
      `- **Competencia técnica:** ${persona.technicalProficiency}`,
      persona.id === targetUsers.primaryPersonaId
        ? '- **Persona principal:** el recorrido principal se diseña para ella.'
        : null,
      '',
      '**Objetivos**',
      '',
      lista(persona.goals),
      '',
      '**Dolores**',
      '',
      lista(persona.painPoints),
    ]
      .filter((linea) => linea !== null)
      .join('\n'),
  );
  return ['## 3. Usuarios y roles', ...personas].join('\n\n');
}

function alcance({ mvpScope, targetUsers }: DiscoveryOutput): string {
  const nombre = new Map(targetUsers.personas.map((persona) => [persona.id, persona.name]));
  const recorrido = [...mvpScope.primaryJourney].sort((a, b) => a.order - b.order);
  return [
    '## 4. Alcance del MVP',
    '',
    '### Recorrido principal',
    '',
    tabla(
      ['Paso', 'Actor', 'Acción', 'Respuesta del sistema'],
      recorrido.map((paso) => [
        String(paso.order),
        `${nombre.get(paso.actorPersonaId) ?? paso.actorPersonaId} (${id(paso.actorPersonaId)})`,
        paso.action,
        paso.systemResponse,
      ]),
    ),
    '',
    '### Incluido en el MVP',
    '',
    lista(mvpScope.includedCapabilities),
    '',
    '### Diferido',
    '',
    lista(mvpScope.deferredCapabilities),
    '',
    '### Supuestos',
    '',
    lista(mvpScope.assumptions),
  ].join('\n');
}

function requisitos({ requirements, businessRules, edgeCases }: DiscoveryOutput): string {
  const detalle = requirements.map((requisito) =>
    [
      `### ${id(requisito.id)} — ${requisito.statement}`,
      '',
      `- **Tipo:** ${requisito.kind}`,
      `- **Prioridad:** ${requisito.priority}`,
      `- **Personas:** ${requisito.personaIds.length === 0 ? 'transversal' : ids(requisito.personaIds)}`,
      '',
      '**Criterios de aceptación**',
      '',
      lista(requisito.acceptanceCriteria),
    ].join('\n'),
  );

  return [
    '## 5. Requisitos',
    ...detalle,
    '## 6. Reglas de negocio',
    tabla(
      ['Id', 'Regla', 'Dónde se hace cumplir', 'Relacionado con'],
      businessRules.map((regla) => [
        id(regla.id),
        regla.statement,
        regla.enforcedAt,
        ids(regla.relatedRefs.map((ref) => ref.id)),
      ]),
    ),
    '## 7. Casos borde',
    tabla(
      ['Id', 'Escenario', 'Comportamiento esperado', 'Severidad'],
      edgeCases.map((caso) => [id(caso.id), caso.scenario, caso.expectedBehavior, caso.severity]),
    ),
  ].join('\n\n');
}

function decisiones(openQuestions: readonly OpenQuestion[]): string {
  const respondidas = openQuestions.filter((pregunta) => pregunta.answer !== null);
  const diferidas = openQuestions.filter(
    (pregunta) => pregunta.answer === null && pregunta.severity === 'deferrable',
  );
  return [
    '## 8. Decisiones del usuario y supuestos diferidos',
    '',
    'Las decisiones son vinculantes. Los supuestos diferidos se aplican tal cual mientras el usuario no diga otra cosa.',
    '',
    '### Decisiones tomadas',
    '',
    tabla(
      ['Pregunta', 'Respuesta'],
      respondidas.map((pregunta) => [pregunta.question, pregunta.answer!]),
      '_Ninguna._',
    ),
    '',
    '### Supuestos diferidos',
    '',
    tabla(
      ['Pregunta', 'Supuesto que se aplica', 'Por qué se puede diferir'],
      diferidas.map((pregunta) => [
        pregunta.question,
        pregunta.fallbackAssumption ?? '—',
        pregunta.rationale,
      ]),
    ),
  ].join('\n');
}

function modeloDeDatos(dataModel: DataModel): string {
  const porId = new Map(dataModel.entities.map((entidad) => [entidad.id, entidad]));
  const columna = (entidadId: string, atributoId: string | null) => {
    if (atributoId === null) return '—';
    const atributo = porId.get(entidadId)?.attributes.find((a) => a.id === atributoId);
    return atributo ? id(atributo.name) : id(atributoId);
  };

  const entidades = dataModel.entities.map((entidad) => {
    const pk = entidad.primaryKey.map((atributoId) => columna(entidad.id, atributoId));
    return [
      `### ${entidad.name} — tabla ${id(entidad.tableName)} (${id(entidad.id)})`,
      '',
      entidad.description,
      '',
      `**Clave primaria:** ${pk.join(', ')}`,
      '',
      tabla(
        ['Columna', 'Tipo', 'Nulo', 'Único', 'Por defecto', 'Descripción'],
        entidad.attributes.map((atributo) => [
          `${id(atributo.name)} (${id(atributo.id)})`,
          [
            atributo.typeParams ? `${atributo.type}(${atributo.typeParams})` : atributo.type,
            atributo.enumValues.length > 0 ? `: ${atributo.enumValues.join(', ')}` : '',
          ].join(''),
          siNo(atributo.nullable),
          siNo(atributo.unique),
          atributo.defaultValue ?? '—',
          atributo.description,
        ]),
      ),
    ].join('\n');
  });

  return [
    '## 9. Modelo de datos',
    ['```mermaid', dataModelToMermaid(dataModel), '```'].join('\n'),
    ...entidades,
    '### Relaciones',
    tabla(
      [
        'Id',
        'Origen',
        'Destino',
        'Cardinalidad',
        'Clave foránea',
        'Tabla puente',
        'Al borrar',
        'Descripción',
      ],
      dataModel.relationships.map((relacion) => [
        id(relacion.id),
        id(porId.get(relacion.fromEntityId)?.tableName ?? relacion.fromEntityId),
        id(porId.get(relacion.toEntityId)?.tableName ?? relacion.toEntityId),
        relacion.cardinality,
        columna(relacion.fromEntityId, relacion.foreignKeyAttributeId),
        relacion.joinTableName ? id(relacion.joinTableName) : '—',
        relacion.onDelete,
        relacion.description,
      ]),
    ),
    '### Índices',
    tabla(
      ['Id', 'Tabla', 'Columnas', 'Único', 'Motivo'],
      dataModel.indexes.map((indice) => [
        id(indice.id),
        id(porId.get(indice.entityId)?.tableName ?? indice.entityId),
        indice.attributeIds.map((atributoId) => columna(indice.entityId, atributoId)).join(', '),
        siNo(indice.unique),
        indice.rationale,
      ]),
    ),
  ].join('\n\n');
}

function api(apiSpec: ApiSpec, dataModel: DataModel): string {
  const tablaDe = new Map(dataModel.entities.map((entidad) => [entidad.id, entidad.tableName]));

  const endpoints = apiSpec.endpoints.map((endpoint) =>
    [
      `### ${endpoint.method} ${endpoint.path} (${id(endpoint.id)})`,
      '',
      endpoint.summary,
      '',
      `- **Ruta completa:** \`${endpoint.method} ${apiSpec.basePath}${endpoint.path}\``,
      `- **Roles autorizados:** ${endpoint.allowedRoles.length === 0 ? 'público' : ids(endpoint.allowedRoles)}`,
      `- **Regla de autorización del backend:** ${endpoint.authorizationRule ?? 'ninguna más allá del rol'}`,
      `- **Tablas que toca:** ${ids(endpoint.touchesEntityIds.map((entidadId) => tablaDe.get(entidadId) ?? entidadId))}`,
      '',
      '**Parámetros**',
      '',
      tabla(
        ['Nombre', 'En', 'Tipo', 'Obligatorio', 'Descripción'],
        endpoint.params.map((param) => [
          id(param.name),
          param.in,
          param.type,
          siNo(param.required),
          param.description,
        ]),
      ),
      '',
      '**Cuerpo de la petición**',
      '',
      endpoint.requestBodyShape === null
        ? '_Sin cuerpo._'
        : ['```', endpoint.requestBodyShape, '```'].join('\n'),
      '',
      '**Respuestas**',
      '',
      ...endpoint.responses.map((respuesta) =>
        [
          `- **${respuesta.status}** — ${respuesta.description}`,
          respuesta.bodyShape === null
            ? ''
            : ['', '  ```', `  ${respuesta.bodyShape.split('\n').join('\n  ')}`, '  ```'].join(
                '\n',
              ),
        ].join(''),
      ),
    ].join('\n'),
  );

  return [
    '## 10. API REST',
    `Todas las rutas cuelgan de ${id(apiSpec.basePath)}.`,
    ...endpoints,
    '### Matriz de autorización',
    'El backend comprueba cada fila; ocultar algo en la interfaz no es suficiente.',
    tabla(
      ['Endpoint', 'Roles', 'Regla adicional'],
      apiSpec.endpoints.map((endpoint) => [
        `${endpoint.method} ${endpoint.path}`,
        endpoint.allowedRoles.length === 0 ? 'público' : ids(endpoint.allowedRoles),
        endpoint.authorizationRule ?? '—',
      ]),
    ),
  ].join('\n\n');
}

function wireframe(bloques: UxSpec['screens'][number]['blocks']): string {
  if (bloques.length === 0) return '_Sin bloques._';
  const porId = new Map(bloques.map((bloque) => [bloque.id, bloque]));
  const hijos = new Set(bloques.flatMap((bloque) => bloque.children));
  const lineas: string[] = [];
  const visitados = new Set<string>();

  const recorrer = (bloqueId: string, nivel: number) => {
    const bloque = porId.get(bloqueId);
    // Un ciclo o un hijo inexistente no puede colgar la plantilla.
    if (bloque === undefined || visitados.has(bloqueId)) return;
    visitados.add(bloqueId);
    lineas.push(`${'  '.repeat(nivel)}- [${bloque.kind}] ${bloque.label} (${id(bloque.id)})`);
    for (const hijo of bloque.children) recorrer(hijo, nivel + 1);
  };

  for (const bloque of bloques) if (!hijos.has(bloque.id)) recorrer(bloque.id, 0);
  for (const bloque of bloques) recorrer(bloque.id, 0);
  return lineas.join('\n');
}

function interfaz(uxSpec: UxSpec, apiSpec: ApiSpec, dataModel: DataModel): string {
  const endpoint = new Map(apiSpec.endpoints.map((e) => [e.id, `${e.method} ${e.path}`]));
  const tablaDe = new Map(dataModel.entities.map((entidad) => [entidad.id, entidad.tableName]));
  const pantalla = new Map(uxSpec.screens.map((p) => [p.id, p]));
  const nombre = (pantallaId: string) =>
    `${pantalla.get(pantallaId)?.name ?? pantallaId} (${id(pantallaId)})`;

  const pantallas = uxSpec.screens.map((p) =>
    [
      `### ${p.name} — ${id(p.route)} (${id(p.id)})`,
      '',
      p.purpose,
      '',
      `- **Visible para:** ${ids(p.visibleToRoles)}`,
      `- **Consume:** ${p.consumesEndpointIds.length === 0 ? '—' : p.consumesEndpointIds.map((e) => `\`${endpoint.get(e) ?? e}\``).join(', ')}`,
      `- **Muestra o edita:** ${ids(p.showsEntityIds.map((e) => tablaDe.get(e) ?? e))}`,
      '',
      '**Wireframe**',
      '',
      wireframe(p.blocks),
    ].join('\n'),
  );

  return [
    '## 11. Interfaz',
    `La aplicación abre en ${nombre(uxSpec.entryScreenId)}. Acá van la estructura de cada pantalla y sus contratos con la API y los datos; los tokens de diseño, los textos y los datos de ejemplo de cada pantalla están en \`design.md\`.`,
    ...pantallas,
    '### Navegación',
    tabla(
      ['Desde', 'Hacia', 'Qué la provoca'],
      uxSpec.navigation.map((arista) => [
        nombre(arista.fromScreenId),
        nombre(arista.toScreenId),
        arista.trigger,
      ]),
    ),
  ].join('\n\n');
}

export function productSpecMarkdown(
  sections: ApprovedSections,
  narrative: DocumentNarrative,
): string {
  const { discovery, dataModel, apiSpec, uxSpec } = sections;
  const plan = [...narrative.implementationPlan];
  const testing = narrative.testingStrategy;

  return [
    `# ${sections.title} — Especificación de producto`,
    '',
    '> Documento autocontenido: es todo lo que hace falta para implementar el producto. Los ids entre comillas invertidas son estables y se citan igual en todo el documento y en `arquitectura.md`.',
    '',
    '## 1. Resumen',
    '',
    narrative.overview,
    '',
    problema(discovery),
    '',
    usuarios(discovery),
    '',
    alcance(discovery),
    '',
    requisitos(discovery),
    '',
    decisiones(sections.openQuestions),
    '',
    modeloDeDatos(dataModel),
    '',
    api(apiSpec, dataModel),
    '',
    interfaz(uxSpec, apiSpec, dataModel),
    '',
    '## 12. Plan de implementación',
    '',
    plan
      .map((paso, indice) =>
        [
          `${indice + 1}. **${paso.title}.** ${paso.description}`,
          paso.refs.length === 0 ? '' : ` (${ids(paso.refs)})`,
        ].join(''),
      )
      .join('\n'),
    '',
    '## 13. Estrategia de testing',
    '',
    '### Pruebas unitarias',
    '',
    'Aprobadas en la etapa 8. Cada caso traza a los requisitos o reglas de negocio que verifica.',
    '',
    unitTestsMarkdown(sections.unitTests),
    '',
    '### Pruebas de integración y API',
    '',
    pasos(testing.integration),
    '',
    '### Pruebas end-to-end (E2E)',
    '',
    pasos(testing.e2e),
    '',
    '### Pruebas de casos borde',
    '',
    pasos(testing.edgeCases),
    '',
  ].join('\n');
}

// --- arquitectura.md ----------------------------------------------------------

export function architectureMarkdown(
  sections: ApprovedSections,
  narrative: DocumentNarrative,
): string {
  const { architecture } = sections;
  const catalogo = new Map(DEFAULT_ARCHITECTURE_CATALOG.map((entrada) => [entrada.id, entrada]));
  const elegida = catalogo.get(architecture.selectedId);
  const nombre = (archId: string) => catalogo.get(archId as never)?.name ?? archId;

  return [
    `# ${sections.title} — Arquitectura`,
    '',
    '> Complementa a `especificacion-producto.md`: los endpoints, pantallas y tablas que se citan acá están definidos allí.',
    '',
    '## 1. Arquitectura seleccionada',
    '',
    `**${nombre(architecture.selectedId)}** (${id(architecture.selectedId)}), del catálogo versión ${architecture.catalogVersion}.`,
    '',
    elegida
      ? [
          `- **Topología:** ${elegida.topology}`,
          `- **Modelo de despliegue:** ${elegida.deploymentModel}`,
          '',
          elegida.summary,
        ].join('\n')
      : '',
    '',
    '## 2. Justificación',
    '',
    architecture.rationale,
    '',
    '## 3. Puntaje en los criterios de decisión',
    '',
    'Puntaje de 1 a 5 que el proyecto obtiene en cada criterio, junto al de la arquitectura elegida.',
    '',
    tabla(
      ['Criterio', 'Proyecto', 'Arquitectura elegida'],
      Object.entries(architecture.projectScores).map(([criterio, puntaje]) => [
        id(criterio),
        String(puntaje),
        elegida ? String(elegida.scores[criterio as keyof typeof elegida.scores] ?? '—') : '—',
      ]),
    ),
    '',
    '## 4. Alternativas descartadas',
    '',
    tabla(
      ['Arquitectura', 'Motivo del descarte'],
      architecture.rejected.map((alternativa) => [
        `${nombre(alternativa.id)} (${id(alternativa.id)})`,
        alternativa.reason,
      ]),
    ),
    '',
    '## 5. Componentes',
    '',
    tabla(
      ['Id', 'Componente', 'Responsabilidad', 'Tecnología'],
      architecture.components.map((componente) => [
        id(componente.id),
        componente.name,
        componente.responsibility,
        componente.technology,
      ]),
    ),
    '',
    '## 6. Cómo encaja con la especificación',
    '',
    narrative.architectureNotes,
    '',
    '## 7. Compromisos y señales de alerta',
    '',
    elegida
      ? [
          '### Compromisos',
          '',
          lista(elegida.tradeoffs),
          '',
          '### Señales de que la arquitectura dejó de servir',
          '',
          lista(elegida.antipatterns),
        ].join('\n')
      : '_La arquitectura elegida no está en el catálogo._',
    '',
  ].join('\n');
}
