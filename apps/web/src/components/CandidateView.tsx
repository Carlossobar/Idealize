import {
  ApiSpec,
  ArchitectureDecision,
  DataModel,
  DiscoveryOutput,
  GeneratedDocuments,
  UnitTestPlan,
  UxSpec,
  type StageId,
} from '@idealize/schemas';
import { Circle, Minus, Sparkles, Star } from 'lucide-react';
import { useState } from 'react';
import { ApiExplorer, ArchitectureDiagram, DataModelDiagram, ScreensGallery } from './views';
import { Markdown } from './Markdown';

/** Lo ya aprobado en el proyecto, para que cada vista pueda cruzar con lo anterior. */
export interface ApprovedContext {
  discovery?: DiscoveryOutput;
  dataModel?: DataModel;
  apiSpec?: ApiSpec;
  /** Nombre de cada fuente `[n]` del brief, para mostrar las citas. */
  sourceNames?: Record<number, string>;
  onCite?: (n: number) => void;
}

/** Agente que produce cada etapa: aparece como firma de la propuesta. */
export const AGENT_OF_STAGE: Record<StageId, string> = {
  'problem-definition': 'A1 Discovery',
  'target-users': 'A1 Discovery',
  'mvp-scope': 'A1 Discovery',
  'data-model': 'A2 DataModel',
  'api-design': 'A3 API Designer',
  'frontend-design': 'A4 UX Designer',
  architecture: 'A5 Architect',
  'unit-tests': 'A7 Unit Tests',
  'final-review': 'A6 DocWriter',
};

/**
 * Lo que el agente propone, presentado para que una persona lo pueda revisar.
 *
 * A1 entrega problema, usuarios y alcance de una vez, pero cada uno tiene su
 * gate: se muestra la parte de la etapa en curso. Si el contenido no valida
 * contra su esquema, se muestra el JSON tal cual: nunca se esconde lo que se
 * aprueba.
 */
export function CandidateView({ stage, candidate, context = {} }: { stage: StageId; candidate: unknown; context?: ApprovedContext }) {
  if (stage === 'problem-definition' || stage === 'target-users' || stage === 'mvp-scope') {
    const discovery = DiscoveryOutput.safeParse(candidate);
    if (discovery.success) return <DiscoveryView stage={stage} value={discovery.data} />;
  }
  if (stage === 'data-model') {
    const modelo = DataModel.safeParse(candidate);
    if (modelo.success) return <DataModelDiagram value={modelo.data} />;
  }
  if (stage === 'api-design') {
    const spec = ApiSpec.safeParse(candidate);
    if (spec.success)
      return (
        <ApiExplorer
          value={spec.data}
          {...(context.discovery
            ? { journey: context.discovery.mvpScope.primaryJourney, personas: context.discovery.targetUsers.personas }
            : {})}
          {...(context.dataModel ? { dataModel: context.dataModel } : {})}
        />
      );
  }
  if (stage === 'frontend-design') {
    const ux = UxSpec.safeParse(candidate);
    if (ux.success)
      return (
        <ScreensGallery
          value={ux.data}
          {...(context.apiSpec ? { apiSpec: context.apiSpec } : {})}
          {...(context.dataModel ? { dataModel: context.dataModel } : {})}
          {...(context.sourceNames ? { sourceNames: context.sourceNames } : {})}
          {...(context.onCite ? { onCite: context.onCite } : {})}
        />
      );
  }
  if (stage === 'architecture') {
    const decision = ArchitectureDecision.safeParse(candidate);
    if (decision.success)
      return (
        <ArchitectureDiagram
          value={decision.data}
          {...(context.discovery
            ? { journey: context.discovery.mvpScope.primaryJourney, personas: context.discovery.targetUsers.personas }
            : {})}
          {...(context.apiSpec ? { apiSpec: context.apiSpec } : {})}
          {...(context.dataModel ? { dataModel: context.dataModel } : {})}
        />
      );
  }
  if (stage === 'unit-tests') {
    const plan = UnitTestPlan.safeParse(candidate);
    if (plan.success) return <UnitTestsView value={plan.data} {...(context.discovery ? { discovery: context.discovery } : {})} />;
  }
  if (stage === 'final-review') {
    const docs = GeneratedDocuments.safeParse(candidate);
    if (docs.success) return <DocumentsView value={docs.data} />;
  }
  return <pre className="json">{JSON.stringify(candidate, null, 2)}</pre>;
}

/** Supuestos de A1 que conviene confirmar antes de aprobar. */
export function assumptionsOf(candidate: unknown): string[] {
  const discovery = DiscoveryOutput.safeParse(candidate);
  return discovery.success ? discovery.data.mvpScope.assumptions : [];
}

function Firma({ stage }: { stage: StageId }) {
  return (
    <p className="firma">
      <Sparkles size={14} aria-hidden="true" />
      {AGENT_OF_STAGE[stage]} · propuesta
    </p>
  );
}

/** Separa la cifra del texto de una meta ("< 5% de sobrantes") para mostrarla en grande. */
function cifra(target: string): { valor: string; resto: string; corta: boolean } {
  const m = target.match(/^\s*([<>≤≥~]?\s*\d[\d.,:]*\s*%?)\s*(.*)$/);
  return m ? { valor: m[1]!.trim(), resto: m[2]!.trim(), corta: true } : { valor: target, resto: '', corta: false };
}

function DiscoveryView({ stage, value }: { stage: StageId; value: DiscoveryOutput }) {
  if (stage === 'target-users') {
    const { personas, primaryPersonaId } = value.targetUsers;
    return (
      <div className="candidato">
        <Firma stage={stage} />
        <h2 className="candidato-titulo">Para quién lo construimos</h2>
        <div className="personas">
          {personas.map((p) => (
            <article key={p.id} className={p.id === primaryPersonaId ? 'persona principal' : 'persona'}>
              <header>
                <h3>{p.name}</h3>
                {p.id === primaryPersonaId && (
                  <span className="etiqueta etiqueta-acento">
                    <Star size={12} aria-hidden="true" /> principal
                  </span>
                )}
              </header>
              <p className="ayuda">
                Rol <code>{p.role}</code> · manejo técnico {p.technicalProficiency}
              </p>
              <h4 className="rotulo">Quiere</h4>
              <ul className="lista-limpia">
                {p.goals.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
              {p.painPoints.length > 0 && (
                <>
                  <h4 className="rotulo">Le duele</h4>
                  <ul className="lista-limpia">
                    {p.painPoints.map((g) => (
                      <li key={g}>{g}</li>
                    ))}
                  </ul>
                </>
              )}
            </article>
          ))}
        </div>
      </div>
    );
  }

  if (stage === 'mvp-scope') {
    const { mvpScope } = value;
    return (
      <div className="candidato">
        <Firma stage={stage} />
        <h2 className="candidato-titulo">El recorrido que el MVP tiene que soportar</h2>
        <ol className="recorrido">
          {mvpScope.primaryJourney.map((paso) => (
            <li key={paso.order}>
              <span className="recorrido-num">{paso.order}</span>
              <div>
                <strong>{paso.action}</strong>
                <p className="ayuda">{paso.systemResponse}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="dos-columnas">
          <section>
            <h3 className="rotulo">Incluido en el MVP</h3>
            <ul className="lista-check">
              {mvpScope.includedCapabilities.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </section>
          {mvpScope.deferredCapabilities.length > 0 && (
            <section>
              <h3 className="rotulo">Para después</h3>
              <ul className="lista-guion">
                {mvpScope.deferredCapabilities.map((c) => (
                  <li key={c}>
                    <Minus size={14} aria-hidden="true" />
                    {c}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <section>
          <h3 className="rotulo">Requisitos</h3>
          <ul className="requisitos">
            {value.requirements.map((r) => (
              <li key={r.id}>
                <span className={`etiqueta prioridad-${r.priority}`}>{r.priority}</span>
                <span>{r.statement}</span>
                <span className="ayuda">{r.kind}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  const { problem } = value;
  return (
    <div className="candidato">
      <Firma stage={stage} />
      <blockquote className="cita-problema">“{problem.statement}”</blockquote>
      <p className="contexto">{problem.context}</p>
      <dl className="metricas">
        {problem.successMetrics.map((m) => {
          // Una meta numérica va en grande; una meta en palabras, como texto.
          const { valor, resto, corta } = cifra(m.target);
          return (
            <div key={m.id}>
              <dt className={corta ? 'metrica-valor' : 'metrica-texto'}>{valor}</dt>
              <dd className="ayuda">{resto ? `${resto} · ${m.metric}` : m.metric}</dd>
            </div>
          );
        })}
      </dl>
      <div className="dos-columnas">
        {problem.currentWorkarounds.length > 0 && (
          <section>
            <h3 className="rotulo">Cómo se resuelve hoy</h3>
            <ul className="lista-guion">
              {problem.currentWorkarounds.map((w) => (
                <li key={w}>
                  <Circle size={14} aria-hidden="true" strokeDasharray="3 3" />
                  {w}
                </li>
              ))}
            </ul>
          </section>
        )}
        {problem.outOfScope.length > 0 && (
          <section>
            <h3 className="rotulo">Fuera de alcance</h3>
            <ul className="lista-guion">
              {problem.outOfScope.map((o) => (
                <li key={o}>
                  <Minus size={14} aria-hidden="true" />
                  {o}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * Los casos de prueba unitaria de A7, uno por ficha. Cada caso muestra todo
 * lo que va a recibir la IA que implemente: nada se resume, porque es lo que
 * se aprueba y lo que se vuelca tal cual en la especificación.
 */
function UnitTestsView({ value, discovery }: { value: UnitTestPlan; discovery?: DiscoveryOutput }) {
  const requisito = (id: string) => discovery?.requirements.find((r) => r.id === id)?.statement;
  const regla = (id: string) => discovery?.businessRules.find((r) => r.id === id)?.statement;
  const cubiertas = new Set(value.cases.flatMap((c) => c.businessRuleIds));
  const sinCaso = (discovery?.businessRules ?? []).filter((r) => !cubiertas.has(r.id));
  return (
    <div className="candidato">
      <Firma stage="unit-tests" />
      <h2 className="candidato-titulo">
        {value.cases.length === 1 ? '1 caso de prueba unitaria' : `${value.cases.length} casos de prueba unitaria`}
      </h2>
      {sinCaso.length > 0 && (
        <p className="aviso aviso-alerta">
          Reglas de negocio sin ningún caso: {sinCaso.map((r) => r.id).join(', ')}
        </p>
      )}
      <ol className="casos-unitarios">
        {value.cases.map((caso) => (
          <li key={caso.id} className="caso-unitario">
            <header>
              <h3>{caso.title}</h3>
              <code>{caso.id}</code>
            </header>
            <p className="contexto">{caso.description}</p>
            <div className="caso-trazas">
              {caso.requirementIds.map((id) => (
                <span key={`r-${id}`} className="etiqueta" title={requisito(id)}>
                  Requisito · {id}
                </span>
              ))}
              {caso.businessRuleIds.map((id) => (
                <span key={`b-${id}`} className="etiqueta etiqueta-acento" title={regla(id)}>
                  Regla · {id}
                </span>
              ))}
            </div>
            <dl className="caso-campos">
              <dt>Objetivo</dt>
              <dd>{caso.target}</dd>
              <dt>Precondiciones</dt>
              <dd>
                <ListaCampo items={caso.preconditions} />
              </dd>
              <dt>Entradas</dt>
              <dd>
                <ListaCampo items={caso.inputs} />
              </dd>
              <dt>Resultado esperado</dt>
              <dd>{caso.expectedResult}</dd>
              <dt>Casos negativos y límite</dt>
              <dd>
                <ListaCampo items={caso.boundaryCases} />
              </dd>
              {caso.dependencies.length > 0 && (
                <>
                  <dt>Dependencias</dt>
                  <dd>
                    <ListaCampo items={caso.dependencies} />
                  </dd>
                </>
              )}
              {caso.mocks.length > 0 && (
                <>
                  <dt>Simular</dt>
                  <dd>
                    <ListaCampo items={caso.mocks} />
                  </dd>
                </>
              )}
              <dt>Framework</dt>
              <dd>{caso.suggestedFramework}</dd>
            </dl>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ListaCampo({ items }: { items: string[] }) {
  if (items.length === 1) return <>{items[0]}</>;
  return (
    <ul className="lista-guion">
      {items.map((item) => (
        <li key={item}>
          <Minus size={14} aria-hidden="true" />
          {item}
        </li>
      ))}
    </ul>
  );
}

/** Los Markdown finales, uno por pestaña: formateados, con la fuente a mano y descargables. */
function DocumentsView({ value }: { value: GeneratedDocuments }) {
  const [activo, setActivo] = useState(0);
  const [fuente, setFuente] = useState(false);
  const doc = value.documents[activo]!;
  const descargar = () => {
    const url = URL.createObjectURL(new Blob([doc.markdown], { type: 'text/markdown;charset=utf-8' }));
    const enlace = Object.assign(document.createElement('a'), { href: url, download: doc.fileName });
    enlace.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="candidato">
      <Firma stage="final-review" />
      <div className="documentos-barra">
        <div className="segmentos" role="tablist" aria-label="Documentos finales">
          {value.documents.map((d, i) => (
            <button key={d.fileName} type="button" role="tab" aria-selected={i === activo} className={i === activo ? 'segmento activo' : 'segmento'} onClick={() => setActivo(i)}>
              {d.fileName}
            </button>
          ))}
        </div>
        <div className="documentos-acciones">
          <button type="button" className="boton boton-secundario boton-chico" aria-pressed={fuente} onClick={() => setFuente((f) => !f)}>
            {fuente ? 'Ver formateado' : 'Ver Markdown'}
          </button>
          <button type="button" className="boton boton-secundario boton-chico" onClick={descargar}>
            Descargar .md
          </button>
        </div>
      </div>
      {doc.danglingReferences.length > 0 && (
        <p className="aviso aviso-alerta">Referencias sin resolver: {doc.danglingReferences.join(', ')}</p>
      )}
      {fuente ? (
        <pre className="markdown-fuente" tabIndex={0} aria-label={doc.fileName}>
          {doc.markdown}
        </pre>
      ) : (
        <article className="documento" aria-label={doc.fileName}>
          <Markdown source={doc.markdown} />
        </article>
      )}
    </div>
  );
}
