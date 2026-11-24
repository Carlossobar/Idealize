import type { ReactNode } from 'react';
import {
  ApiSpec,
  ArchitectureDecision,
  DEFAULT_ARCHITECTURE_CATALOG,
  DataModel,
  DiscoveryOutput,
  GeneratedDocuments,
  UnitTestPlan,
  UxSpec,
  contrastChecks,
  type ConsistencyFinding,
  type OpenQuestion,
  type StageId,
} from '@idealize/schemas';
import { SECTION_OF_STAGE } from '../stages';
import { showComponent, showEndpoint } from './views/api-events';

/** Un punto de definición: qué tiene que quedar claro, si ya lo está y qué se acordó. */
export interface SpecPoint {
  label: string;
  done: boolean;
  /** Lo acordado, tal como quedó en la propuesta. Se ve al abrir el punto. */
  detail: ReactNode;
}

/**
 * Puntos de definición de una etapa, calculados de lo que el agente propuso.
 * El Discovery sigue lo que pide la primera etapa de Ideator: problema,
 * usuarios, resultado esperado, alcance, recorrido, requisitos, restricciones,
 * casos borde y ninguna decisión bloqueante abierta.
 */
export function specPoints(
  stage: StageId,
  candidate: unknown,
  questions: OpenQuestion[],
  warnings: ConsistencyFinding[],
): SpecPoint[] {
  const abiertas = questions.filter((q) => q.severity === 'blocking');
  const sinBloqueantes: SpecPoint = {
    label: 'Sin preguntas bloqueantes',
    done: !abiertas.some((q) => q.answer === null),
    detail:
      abiertas.length === 0 ? (
        <Nada>El validador no encontró decisiones que detengan esta etapa.</Nada>
      ) : (
        <Lista
          items={abiertas.map((q) => (
            <Par key={q.id} k={q.question} v={q.answer ?? 'Sin responder'} />
          ))}
        />
      ),
  };
  const errores = warnings.filter((w) => w.severity === 'error');
  const sinContradicciones: SpecPoint = {
    label: 'Sin contradicciones sin resolver',
    done: candidate != null && errores.length === 0,
    detail:
      errores.length === 0 ? (
        <Nada>El validador no encontró contradicciones entre etapas.</Nada>
      ) : (
        <Lista items={errores.map((e) => e.message)} />
      ),
  };

  switch (SECTION_OF_STAGE[stage]) {
    case 'discovery':
      return [...discovery(candidate), sinBloqueantes];
    case 'dataModel':
      return [...dataModel(candidate), sinContradicciones, sinBloqueantes];
    case 'apiSpec':
      return [...apiSpec(candidate), sinContradicciones, sinBloqueantes];
    case 'uxSpec':
      return [...uxSpec(candidate), sinContradicciones, sinBloqueantes];
    case 'architecture':
      return [...architecture(candidate), sinContradicciones, sinBloqueantes];
    case 'unitTests':
      return [...unitTests(candidate), sinContradicciones, sinBloqueantes];
    default:
      return [...documents(candidate), sinContradicciones, sinBloqueantes];
  }
}

function discovery(candidate: unknown): SpecPoint[] {
  const r = DiscoveryOutput.safeParse(candidate);
  const d = r.success ? r.data : null;
  const personas = d?.targetUsers.personas ?? [];
  const nombre = (id: string) => personas.find((p) => p.id === id)?.name ?? id;
  const requisitos = d?.requirements ?? [];
  const noFuncionales = requisitos.filter((x) => x.kind === 'no-funcional');
  const fuera = [...(d?.mvpScope.deferredCapabilities ?? []), ...(d?.problem.outOfScope ?? [])];

  return [
    {
      label: 'Problema definido',
      done: Boolean(d?.problem.statement && d.problem.context),
      detail: d && (
        <>
          <Campo titulo="El problema">{d.problem.statement}</Campo>
          <Campo titulo="Contexto">{d.problem.context}</Campo>
          {d.problem.currentWorkarounds.length > 0 && (
            <Campo titulo="Cómo se resuelve hoy">
              <Lista items={d.problem.currentWorkarounds} />
            </Campo>
          )}
        </>
      ),
    },
    {
      label: 'Usuarios objetivo definidos',
      done: personas.length > 0 && personas.some((p) => p.id === d?.targetUsers.primaryPersonaId),
      detail: personas.length > 0 && (
        <Lista
          items={personas.map((p) => (
            <div key={p.id}>
              <strong>{p.name}</strong> <code>{p.role}</code>
              {p.id === d?.targetUsers.primaryPersonaId && (
                <span className="etiqueta etiqueta-acento">Principal</span>
              )}
              <Lista items={p.goals} />
            </div>
          ))}
        />
      ),
    },
    {
      label: 'Resultado esperado definido',
      done: (d?.problem.successMetrics.length ?? 0) > 0,
      detail: d && (
        <Lista
          items={d.problem.successMetrics.map((m) => (
            <Par key={m.id} k={m.metric} v={m.target} />
          ))}
        />
      ),
    },
    {
      label: 'Alcance del MVP definido',
      done: (d?.mvpScope.includedCapabilities.length ?? 0) > 0 && fuera.length > 0,
      detail: d && (
        <>
          <Campo titulo="Incluye">
            <Lista items={d.mvpScope.includedCapabilities} />
          </Campo>
          {fuera.length > 0 && (
            <Campo titulo="Queda fuera">
              <Lista items={fuera} />
            </Campo>
          )}
        </>
      ),
    },
    {
      label: 'Recorrido principal definido',
      done: (d?.mvpScope.primaryJourney.length ?? 0) >= 2,
      detail: d && (
        <ol className="spec-detalle-lista">
          {[...d.mvpScope.primaryJourney]
            .sort((a, b) => a.order - b.order)
            .map((paso) => (
              <li key={paso.order}>
                <strong>{nombre(paso.actorPersonaId)}:</strong> {paso.action}
                <span className="spec-respuesta">→ {paso.systemResponse}</span>
              </li>
            ))}
        </ol>
      ),
    },
    {
      label: 'Requisitos verificables',
      done: requisitos.length > 0 && requisitos.every((x) => x.acceptanceCriteria.length > 0),
      detail: requisitos.length > 0 && (
        <Lista
          items={requisitos.map((x) => (
            <div key={x.id}>
              {x.statement} <span className="etiqueta">{x.priority}</span>
              <Lista items={x.acceptanceCriteria} />
            </div>
          ))}
        />
      ),
    },
    {
      label: 'Restricciones y reglas registradas',
      done: (d?.businessRules.length ?? 0) > 0 || noFuncionales.length > 0,
      detail: d && (
        <>
          {d.businessRules.length > 0 && (
            <Campo titulo="Reglas de negocio">
              <Lista
                items={d.businessRules.map((b) => (
                  <Par key={b.id} k={b.statement} v={`Se valida en: ${b.enforcedAt}`} />
                ))}
              />
            </Campo>
          )}
          {noFuncionales.length > 0 && (
            <Campo titulo="Restricciones (no funcionales)">
              <Lista items={noFuncionales.map((x) => x.statement)} />
            </Campo>
          )}
        </>
      ),
    },
    {
      label: 'Casos borde considerados',
      done: (d?.edgeCases.length ?? 0) > 0,
      detail: d && (
        <Lista
          items={d.edgeCases.map((e) => (
            <Par key={e.id} k={e.scenario} v={e.expectedBehavior} />
          ))}
        />
      ),
    },
  ];
}

function dataModel(candidate: unknown): SpecPoint[] {
  const r = DataModel.safeParse(candidate);
  const m = r.success ? r.data : null;
  const entidad = (id: string) => m?.entities.find((e) => e.id === id)?.name ?? id;
  return [
    {
      label: 'Entidades definidas',
      done: (m?.entities.length ?? 0) > 0,
      detail: m && (
        <Lista
          items={m.entities.map((e) => (
            <Par
              key={e.id}
              k={
                <>
                  {e.name} <code>{e.tableName}</code>
                </>
              }
              v={`${e.description} · ${e.attributes.length} atributos`}
            />
          ))}
        />
      ),
    },
    {
      label: 'Relaciones declaradas',
      done: (m?.relationships.length ?? 0) > 0 || (m?.entities.length ?? 0) === 1,
      detail: m && (
        <Lista
          items={m.relationships.map((x) => (
            <Par
              key={x.id}
              k={`${entidad(x.fromEntityId)} ${x.cardinality} ${entidad(x.toEntityId)}`}
              v={`${x.description} · al borrar: ${x.onDelete}`}
            />
          ))}
        />
      ),
    },
    {
      label: 'Índices justificados',
      done:
        (m?.indexes.length ?? 0) > 0 &&
        (m?.indexes.every((i) => i.rationale.trim() !== '') ?? false),
      detail: m && (
        <Lista
          items={m.indexes.map((i) => (
            <Par
              key={i.id}
              k={`${entidad(i.entityId)} (${i.attributeIds.join(', ')})${i.unique ? ' · único' : ''}`}
              v={i.rationale}
            />
          ))}
        />
      ),
    },
  ];
}

function apiSpec(candidate: unknown): SpecPoint[] {
  const r = ApiSpec.safeParse(candidate);
  const a = r.success ? r.data : null;
  const endpoints = a?.endpoints ?? [];
  const ruta = (e: (typeof endpoints)[number]) => (
    <code>
      {e.method} {e.path}
    </code>
  );
  return [
    {
      label: 'Endpoints definidos',
      done: endpoints.length > 0,
      detail: (
        <Lista
          items={endpoints.map((e) => (
            <Par
              key={e.id}
              k={
                <span className="spec-endpoint">
                  {ruta(e)}
                  <button
                    type="button"
                    className="spec-ir"
                    aria-label={`Ver ${e.method} ${e.path} en el hilo`}
                    onClick={() => showEndpoint(e.id)}
                  >
                    Ver →
                  </button>
                </span>
              }
              v={e.summary}
            />
          ))}
        />
      ),
    },
    {
      label: 'Errores declarados',
      done:
        endpoints.length > 0 && endpoints.every((e) => e.responses.some((x) => x.status >= 400)),
      detail: (
        <Lista
          items={endpoints.map((e) => (
            <Par
              key={e.id}
              k={ruta(e)}
              v={e.responses.map((x) => `${x.status} ${x.description}`).join(' · ')}
            />
          ))}
        />
      ),
    },
    {
      label: 'Autorización por endpoint',
      done:
        endpoints.length > 0 &&
        endpoints.every((e) => e.allowedRoles.length === 0 || e.authorizationRule !== null),
      detail: (
        <Lista
          items={endpoints.map((e) => (
            <Par
              key={e.id}
              k={ruta(e)}
              v={
                e.allowedRoles.length === 0
                  ? 'Público'
                  : `${e.allowedRoles.join(', ')} · ${e.authorizationRule ?? 'sin regla'}`
              }
            />
          ))}
        />
      ),
    },
  ];
}

function uxSpec(candidate: unknown): SpecPoint[] {
  const r = UxSpec.safeParse(candidate);
  const u = r.success ? r.data : null;
  const pantalla = (id: string) => u?.screens.find((s) => s.id === id)?.name ?? id;
  return [
    {
      label: 'Pantallas definidas',
      done: (u?.screens.length ?? 0) > 0,
      detail: u && (
        <Lista
          items={u.screens.map((s) => (
            <Par
              key={s.id}
              k={
                <>
                  {s.name} <code>{s.route}</code>
                </>
              }
              v={`${s.purpose} · la ven: ${s.visibleToRoles.join(', ')}`}
            />
          ))}
        />
      ),
    },
    {
      label: 'Pantalla de entrada',
      done: Boolean(u && u.screens.some((s) => s.id === u.entryScreenId)),
      detail: u && <p>{pantalla(u.entryScreenId)}</p>,
    },
    {
      label: 'Navegación entre pantallas',
      done: (u?.navigation.length ?? 0) > 0 || (u?.screens.length ?? 0) === 1,
      detail: u && (
        <Lista
          items={u.navigation.map((n, i) => (
            <Par
              key={i}
              k={`${pantalla(n.fromScreenId)} → ${pantalla(n.toScreenId)}`}
              v={n.trigger}
            />
          ))}
        />
      ),
    },
    ...sistemaVisual(u),
  ];
}

const ESTRUCTURA_APP = {
  'barra-lateral': 'Menú en barra lateral',
  'barra-superior': 'Menú en barra superior',
  'pestanas-inferiores': 'Pestañas abajo',
} as const;

/** Los puntos del sistema visual y del contenido de las pantallas (A4). */
function sistemaVisual(u: UxSpec | null): SpecPoint[] {
  const sv = u?.visualSystem ?? null;
  const contraste = sv ? contrastChecks(sv) : [];
  const conContenido = (b: UxSpec['screens'][number]['blocks'][number]) =>
    b.text !== null ||
    b.fields.length > 0 ||
    b.columns.length > 0 ||
    b.items.length > 0 ||
    b.metrics.length > 0 ||
    b.cards.length > 0;
  const pantallasConContenido = (u?.screens ?? []).filter((s) => s.blocks.some(conContenido));
  const tomados = sv
    ? Object.values(sv.palette).filter((c) => c.fromSource !== null).length
    : 0;
  return [
    {
      label: 'Sistema visual desde las fuentes',
      done: sv !== null,
      detail: sv ? (
        <>
          {sv.concept && <Campo titulo="Concepto">{sv.concept}</Campo>}
          <Campo titulo="Estructura de la app">
            {ESTRUCTURA_APP[sv.appShell]} · pensada primero para {sv.primaryDevice}
          </Campo>
          <Campo titulo="Tipografías">
            {sv.headingFont} para títulos · {sv.bodyFont} para texto
            {sv.dataFont ? ` · ${sv.dataFont} para códigos y cifras` : ''}
          </Campo>
          <Campo titulo="Forma, densidad y tono">
            {sv.shape} · {sv.density === 'comoda' ? 'cómoda' : 'compacta'} · {sv.tone}
          </Campo>
          <Campo titulo="De las fuentes de inspiración">
            {sv.inspiration.length > 0 ? (
              <Lista
                items={sv.inspiration.map((f) => (
                  <Par key={f.source} k={`Fuente [${f.source}]`} v={f.taken.join(' · ')} />
                ))}
              />
            ) : (
              <Nada>No hubo fuentes con colores ni tipografías: se decidió desde el producto.</Nada>
            )}
          </Campo>
          {tomados > 0 && <Nada>{tomados} de 8 colores de la paleta vienen de las fuentes.</Nada>}
        </>
      ) : (
        <Nada>Esta propuesta es anterior al sistema visual: solo tiene wireframes.</Nada>
      ),
    },
    {
      label: 'Contraste accesible (AA)',
      done: sv !== null && contraste.every((c) => c.ok),
      detail: sv ? (
        <Lista
          items={contraste.map((c) => (
            <Par
              key={c.pair}
              k={c.pair}
              v={`${c.ratio.toFixed(1).replace('.', ',')}:1 · ${c.ok ? 'cumple AA' : 'no cumple AA (mínimo 4,5:1)'}`}
            />
          ))}
        />
      ) : (
        <Nada>Sin sistema visual no hay colores que medir.</Nada>
      ),
    },
    {
      label: 'Pantallas con contenido',
      done: (u?.screens.length ?? 0) > 0 && pantallasConContenido.length === u!.screens.length,
      detail: u && (
        <Lista
          items={u.screens.map((s) => (
            <Par
              key={s.id}
              k={s.name}
              v={
                s.blocks.some(conContenido)
                  ? `${s.blocks.filter(conContenido).length} de ${s.blocks.length} bloques con contenido`
                  : 'Solo estructura'
              }
            />
          ))}
        />
      ),
    },
  ];
}

function architecture(candidate: unknown): SpecPoint[] {
  const r = ArchitectureDecision.safeParse(candidate);
  const a = r.success ? r.data : null;
  const nombreArq = (id: string) => DEFAULT_ARCHITECTURE_CATALOG.find((e) => e.id === id)?.name ?? id;
  const nombre = (id: string) => a?.components.find((c) => c.id === id)?.name ?? id;
  const enFlujo = new Set((a?.connections ?? []).flatMap((k) => [k.from, k.to]));
  const sueltos = (a?.components ?? []).filter((c) => !enFlujo.has(c.id));
  return [
    {
      label: 'Arquitectura elegida y justificada',
      done: Boolean(a?.rationale),
      detail: a && <Campo titulo={nombreArq(a.selectedId)}>{a.summary || a.rationale}</Campo>,
    },
    {
      label: 'Componentes definidos',
      done: (a?.components.length ?? 0) > 0,
      detail: a && (
        <Lista
          items={a.components.map((c) => (
            <Par
              key={c.id}
              k={
                <span className="spec-endpoint">
                  {c.name}
                  <button
                    type="button"
                    className="spec-ir"
                    aria-label={`Ver la ficha de ${c.name} en el hilo`}
                    onClick={() => showComponent(c.id)}
                  >
                    Ver →
                  </button>
                </span>
              }
              v={c.technology}
            />
          ))}
        />
      ),
    },
    {
      label: 'Conexiones entre componentes',
      done: (a?.connections.length ?? 0) > 0 && sueltos.length === 0,
      detail: a && (
        <>
          <Lista
            items={a.connections.map((k) => (
              <Par key={`${k.from}-${k.to}`} k={`${nombre(k.from)} → ${nombre(k.to)}`} v={k.label} />
            ))}
          />
          {sueltos.length > 0 && (
            <Nada>Sin ningún flujo: {sueltos.map((c) => c.name).join(', ')}.</Nada>
          )}
        </>
      ),
    },
    {
      label: 'Alternativas descartadas',
      done: (a?.rejected.length ?? 0) > 0,
      detail: a && (
        <Lista
          items={a.rejected.map((x) => (
            <Par key={x.id} k={nombreArq(x.id)} v={x.reason} />
          ))}
        />
      ),
    },
  ];
}

function unitTests(candidate: unknown): SpecPoint[] {
  const r = UnitTestPlan.safeParse(candidate);
  const casos = r.success ? r.data.cases : [];
  const reglas = [...new Set(casos.flatMap((c) => c.businessRuleIds))];
  const requisitos = [...new Set(casos.flatMap((c) => c.requirementIds))];
  return [
    {
      label: 'Casos de prueba definidos',
      done: casos.length > 0,
      detail: (
        <Lista
          items={casos.map((c) => (
            <Par key={c.id} k={c.title} v={c.target} />
          ))}
        />
      ),
    },
    {
      label: 'Trazados a requisitos o reglas',
      done: casos.length > 0 && casos.every((c) => c.requirementIds.length + c.businessRuleIds.length > 0),
      detail: casos.length > 0 && (
        <>
          <Campo titulo="Reglas de negocio">
            {reglas.length > 0 ? reglas.join(', ') : <Nada>Ningún caso cita reglas.</Nada>}
          </Campo>
          <Campo titulo="Requisitos">
            {requisitos.length > 0 ? requisitos.join(', ') : <Nada>Ningún caso cita requisitos.</Nada>}
          </Campo>
        </>
      ),
    },
    {
      label: 'Resultados esperados verificables',
      done: casos.length > 0 && casos.every((c) => c.expectedResult.trim() !== ''),
      detail: (
        <Lista
          items={casos.map((c) => (
            <Par key={c.id} k={c.title} v={c.expectedResult} />
          ))}
        />
      ),
    },
    {
      label: 'Casos negativos y límite',
      done: casos.length > 0 && casos.every((c) => c.boundaryCases.length > 0),
      detail: (
        <Lista
          items={casos.map((c) => (
            <Par key={c.id} k={c.title} v={c.boundaryCases.join(' · ')} />
          ))}
        />
      ),
    },
  ];
}

function documents(candidate: unknown): SpecPoint[] {
  const r = GeneratedDocuments.safeParse(candidate);
  const g = r.success ? r.data : null;
  return [
    {
      label: 'Documentos generados',
      done: (g?.documents.length ?? 0) === 3,
      detail: g && (
        <Lista
          items={g.documents.map((x) => (
            <code key={x.kind}>{x.fileName}</code>
          ))}
        />
      ),
    },
    {
      label: 'Sin referencias colgantes',
      done: Boolean(g && g.documents.every((x) => x.danglingReferences.length === 0)),
      detail: g && (
        <Lista
          items={g.documents.map((x) => (
            <Par
              key={x.kind}
              k={x.fileName}
              v={
                x.danglingReferences.length === 0
                  ? 'Todas las referencias existen'
                  : x.danglingReferences.join(', ')
              }
            />
          ))}
        />
      ),
    },
  ];
}

function Campo({ titulo, children }: { titulo: ReactNode; children: ReactNode }) {
  return (
    <div className="spec-campo">
      <p className="spec-campo-titulo">{titulo}</p>
      <div>{children}</div>
    </div>
  );
}

function Lista({ items }: { items: ReactNode[] }) {
  if (items.length === 0) return <Nada>Nada definido todavía.</Nada>;
  return (
    <ul className="spec-detalle-lista">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

/** Algo y lo que se acordó sobre ello: una métrica y su umbral, un caso y su comportamiento. */
function Par({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <>
      <strong>{k}</strong>
      <span className="spec-respuesta">{v}</span>
    </>
  );
}

function Nada({ children }: { children: ReactNode }) {
  return <p className="ayuda">{children}</p>;
}
