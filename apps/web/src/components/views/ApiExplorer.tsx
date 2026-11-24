import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiSpec, DataModel, Endpoint, UserPersona } from '@idealize/schemas';
import {
  groupByResource,
  matchJourney,
  statusEs,
  type JourneyStep,
  type Station,
} from './api-journey';
import { askCopilot, onShowEndpoint } from './api-events';
import { Icon } from './icons';
import { MethodBadge, prettyShape } from './shared';
import './views.css';

export type { JourneyStep } from './api-journey';

/**
 * La API contada como el recorrido principal, en una sola columna dentro del
 * hilo: cada paso dice quién hace qué y debajo el endpoint que lo hace
 * posible. El endpoint se despliega en su lugar como una ficha que se lee de
 * arriba abajo (qué hace, quién, qué envías, qué recibes, qué puede fallar).
 * Los pasos sin endpoint se ven, y lo que no está en el recorrido queda al
 * final agrupado por recurso.
 */
export function ApiExplorer({
  value,
  journey,
  personas,
  dataModel,
}: {
  value: ApiSpec;
  journey?: JourneyStep[];
  personas?: UserPersona[];
  dataModel?: DataModel;
}) {
  const estaciones = useMemo(
    () => (journey && journey.length > 0 ? matchJourney(journey, value, dataModel) : []),
    [journey, value, dataModel],
  );
  const enRecorrido = new Set(estaciones.flatMap((s) => (s.endpoint ? [s.endpoint.id] : [])));
  const otros = groupByResource({
    ...value,
    endpoints: value.endpoints.filter((e) => !enRecorrido.has(e.id)),
  });
  const recursos = groupByResource(value).length;
  const conEndpoint = estaciones.filter((s) => s.endpoint).length;
  const nombreEntidad = new Map((dataModel?.entities ?? []).map((e) => [e.id, e.tableName]));
  const nombrePersona = new Map((personas ?? []).map((p) => [p.id, p.name]));

  // Sin recorrido no hay dónde contar la historia: se abre el primer endpoint.
  const [abiertos, setAbiertos] = useState<Set<string>>(() => {
    const primero = estaciones.find((s) => s.endpoint)?.endpoint?.id ?? value.endpoints[0]?.id;
    return new Set(primero ? [primero] : []);
  });
  const alternar = (id: string) =>
    setAbiertos((a) => {
      const n = new Set(a);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const raiz = useRef<HTMLElement>(null);
  const [aMostrar, setAMostrar] = useState<string | null>(null);
  useEffect(
    () =>
      onShowEndpoint((id) => {
        if (!value.endpoints.some((e) => e.id === id)) return;
        setAbiertos((a) => new Set(a).add(id));
        setAMostrar(id);
      }),
    [value],
  );
  // Después de abrirla, para que la ficha ya ocupe su lugar al desplazarse.
  useEffect(() => {
    if (aMostrar === null) return;
    raiz.current
      ?.querySelector(`[data-endpoint="${CSS.escape(aMostrar)}"]`)
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setAMostrar(null);
  }, [aMostrar]);

  const ficha = (e: Endpoint) => (
    <Ficha endpoint={e} basePath={value.basePath} entityName={nombreEntidad} />
  );
  const yaMostrados = new Set<string>();
  const fila = (e: Endpoint) => {
    // Un endpoint puede servir a dos pasos: el ancla de "Ver →" va al primero.
    const primero = !yaMostrados.has(e.id);
    yaMostrados.add(e.id);
    return (
      <EndpointFila
        endpoint={e}
        open={abiertos.has(e.id)}
        anchor={primero}
        onToggle={() => alternar(e.id)}
      >
        {ficha(e)}
      </EndpointFila>
    );
  };

  return (
    <section ref={raiz} className="v-raiz v-api2" aria-label="Diseño de la API">
      <div className="v-api2-resumen">
        <Dato
          valor={value.endpoints.length}
          texto={value.endpoints.length === 1 ? 'endpoint' : 'endpoints'}
        />
        <Dato valor={recursos} texto={recursos === 1 ? 'recurso' : 'recursos'} />
        {estaciones.length > 0 && (
          <Dato valor={`${conEndpoint} de ${estaciones.length}`} texto="pasos con endpoint" />
        )}
        {estaciones.length > conEndpoint && (
          <Dato
            alerta
            valor={estaciones.length - conEndpoint}
            texto={
              estaciones.length - conEndpoint === 1
                ? 'paso sin endpoint propio'
                : 'pasos sin endpoint propio'
            }
          />
        )}
      </div>

      {estaciones.length > 0 && (
        <section aria-label="El recorrido, paso a paso">
          <p className="v-api2-titulo">El recorrido, paso a paso</p>
          <ol className="v-api2-ruta">
            {estaciones.map((s, i) => (
              <li
                key={s.step.order}
                className={`v-api2-paso${s.endpoint ? '' : ' v-api2-paso--sin'}`}
              >
                <span className="v-api2-num" aria-hidden="true">
                  {i + 1}
                </span>
                <p className="v-api2-accion">
                  <b>{nombrePersona.get(s.step.actorPersonaId) ?? s.step.actorPersonaId}:</b>{' '}
                  {s.step.action}
                </p>
                {s.endpoint ? fila(s.endpoint) : <SinEndpoint estaciones={estaciones} indice={i} />}
              </li>
            ))}
          </ol>
        </section>
      )}

      {otros.length > 0 && (
        <section aria-label={estaciones.length > 0 ? 'Otros endpoints' : 'Endpoints por recurso'}>
          <p className="v-api2-titulo">
            {estaciones.length > 0
              ? 'Otros endpoints · fuera del recorrido'
              : 'Endpoints por recurso'}
          </p>
          <div className="v-api2-recursos">
            {otros.map((g) => (
              <section
                key={g.resource}
                className="v-api2-recurso"
                aria-label={`Recurso ${g.resource}`}
              >
                <h4>
                  <Icon name="carpeta" size={14} />
                  <span>{g.resource}</span>
                  <span className="v-apagado">{g.endpoints.length}</span>
                </h4>
                <ul>
                  {g.endpoints.map((e) => (
                    <li key={e.id}>{fila(e)}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}

function Dato({
  valor,
  texto,
  alerta = false,
}: {
  valor: number | string;
  texto: string;
  alerta?: boolean;
}) {
  return (
    <div className={`v-api2-dato${alerta ? ' v-api2-dato--alerta' : ''}`}>
      <b>{valor}</b>
      <span>{texto}</span>
    </div>
  );
}

/** Un paso que no tiene endpoint: puede que lo resuelva el anterior, o puede que falte uno. */
function SinEndpoint({ estaciones, indice }: { estaciones: Station[]; indice: number }) {
  let previo = -1;
  for (let i = indice - 1; i >= 0; i--)
    if (estaciones[i]!.endpoint) {
      previo = i;
      break;
    }
  const ep = previo >= 0 ? estaciones[previo]!.endpoint! : null;
  return (
    <p className="v-api2-sin">
      {ep ? (
        <>
          Sin endpoint propio: puede resolverlo{' '}
          <code>
            {ep.method} {ep.path}
          </code>{' '}
          del paso {previo + 1}. Si no, pide al Copiloto que agregue uno.
        </>
      ) : (
        <>
          Sin endpoint propio. Si este paso guarda o consulta algo, pide al Copiloto que agregue
          uno.
        </>
      )}
    </p>
  );
}

function EndpointFila({
  endpoint,
  open,
  anchor,
  onToggle,
  children,
}: {
  endpoint: Endpoint;
  open: boolean;
  anchor: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  const idFicha = `ficha-${endpoint.id}${anchor ? '' : '-2'}`;
  return (
    <div
      className={`v-api2-ep${open ? ' v-abierto' : ''}`}
      {...(anchor ? { 'data-endpoint': endpoint.id } : {})}
    >
      <button
        type="button"
        className="v-api2-ep-fila"
        aria-expanded={open}
        aria-controls={idFicha}
        aria-label={`${endpoint.method} ${endpoint.path}`}
        onClick={onToggle}
      >
        <MethodBadge method={endpoint.method} size="chico" />
        <span className="v-mono v-api2-ruta">{endpoint.path}</span>
        <span className="v-chips">
          {endpoint.allowedRoles.length > 0 ? (
            endpoint.allowedRoles.map((r) => (
              <span key={r} className="v-chip v-chip--suave">
                {r}
              </span>
            ))
          ) : (
            <span className="v-chip v-chip--suave">público</span>
          )}
        </span>
        <span className="v-api2-chevron" aria-hidden="true">
          <Icon name="flecha" size={13} />
        </span>
      </button>
      {open && (
        <div
          id={idFicha}
          className="v-api2-ficha"
          role="region"
          aria-label={`Ficha de ${endpoint.method} ${endpoint.path}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

const DONDE: Record<Endpoint['params'][number]['in'], string> = {
  path: 'en la ruta',
  query: 'en la consulta',
  header: 'en la cabecera',
};

type Estado = 'listo' | 'enviando' | 'respondido';

function Ficha({
  endpoint,
  basePath,
  entityName,
}: {
  endpoint: Endpoint;
  basePath: string;
  entityName: Map<string, string>;
}) {
  const [estado, setEstado] = useState<Estado>('listo');
  const [verJson, setVerJson] = useState(false);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (temporizador.current) clearTimeout(temporizador.current);
    },
    [],
  );

  const exito =
    endpoint.responses.filter((r) => r.status < 300).sort((a, b) => a.status - b.status)[0] ?? null;
  const errores = endpoint.responses
    .filter((r) => r.status >= 400)
    .sort((a, b) => a.status - b.status);
  const peticion = prettyShape(endpoint.requestBodyShape);
  const respuesta = exito ? prettyShape(exito.bodyShape) : null;
  const sinRegla = endpoint.allowedRoles.length > 0 && endpoint.authorizationRule === null;

  const simular = () => {
    setEstado('enviando');
    temporizador.current = setTimeout(() => {
      setEstado('respondido');
      setVerJson(true);
    }, 650);
  };

  return (
    <>
      <Fila titulo="Qué hace">
        <p>{endpoint.summary}</p>
      </Fila>

      <Fila titulo="Quién">
        <p className="v-api2-quien">
          {endpoint.allowedRoles.length > 0 ? (
            endpoint.allowedRoles.map((r) => (
              <span key={r} className="v-chip v-chip--suave">
                {r}
              </span>
            ))
          ) : (
            <span className="v-chip v-chip--suave">público</span>
          )}
          {endpoint.authorizationRule && <span>{endpoint.authorizationRule}</span>}
        </p>
        {sinRegla && (
          <p className="v-api2-aviso">No declara qué revisa el backend además de tener el rol.</p>
        )}
      </Fila>

      <Fila titulo="Envías">
        {endpoint.params.length > 0 && (
          <ul className="v-api2-params">
            {endpoint.params.map((p) => (
              <li key={`${p.in}-${p.name}`}>
                <code className="v-fuerte">{p.name}</code>
                <span className="v-apagado">
                  {DONDE[p.in]} · {p.type}
                  {p.required ? '' : ' · opcional'}
                </span>
                <span>{p.description}</span>
              </li>
            ))}
          </ul>
        )}
        {peticion ? (
          <pre className="v-json v-api2-json" tabIndex={0} aria-label="Cuerpo de la petición">
            <code>{peticion}</code>
          </pre>
        ) : (
          <p className="v-apagado">Nada en el cuerpo.</p>
        )}
      </Fila>

      <Fila titulo="Recibes">
        {exito ? (
          <>
            <p className="v-api2-recibes">
              <span className="v-api2-ok">
                <span className="v-punto" aria-hidden="true" />
                {exito.status} · {statusEs(exito.status)}
              </span>
              {estado === 'respondido' && <span className="v-chip v-chip--suave">simulado</span>}
            </p>
            <p>{exito.description}</p>
            {respuesta && (
              <>
                <button
                  type="button"
                  className="v-api2-plegable"
                  aria-expanded={verJson}
                  onClick={() => setVerJson((v) => !v)}
                >
                  {verJson ? 'Ocultar la respuesta en JSON' : 'Ver la respuesta en JSON'}
                </button>
                {verJson && (
                  <pre
                    className="v-json v-api2-json"
                    tabIndex={0}
                    aria-label="Cuerpo de la respuesta"
                  >
                    <code>{respuesta}</code>
                  </pre>
                )}
              </>
            )}
          </>
        ) : (
          <p className="v-api2-aviso">No declara una respuesta exitosa.</p>
        )}
      </Fila>

      {errores.length > 0 && (
        <Fila titulo="Si algo sale mal">
          <ul className="v-api2-errores">
            {errores.map((r) => (
              <li key={r.status}>
                <span className="v-api2-codigo">{r.status}</span>
                <span>
                  <b>{statusEs(r.status)}.</b> {r.description}
                </span>
              </li>
            ))}
          </ul>
        </Fila>
      )}

      {endpoint.touchesEntityIds.length > 0 && (
        <Fila titulo="Toca">
          <p className="v-chips">
            {endpoint.touchesEntityIds.map((id) => (
              <span key={id} className="v-api2-tabla">
                {entityName.get(id) ?? id}
              </span>
            ))}
          </p>
        </Fila>
      )}

      <div className="v-api2-acciones">
        <button
          type="button"
          className="v-boton-oscuro"
          onClick={simular}
          disabled={estado === 'enviando'}
        >
          <Icon name="enviar" size={12} />
          {estado === 'enviando' ? 'Simulando…' : 'Simular llamada'}
        </button>
        <button
          type="button"
          className="v-api2-boton"
          onClick={() => askCopilot(`Sobre ${endpoint.method} ${basePath}${endpoint.path}: `)}
        >
          <Icon name="chispa" size={12} />
          Preguntar al Copiloto sobre este endpoint
        </button>
        <span className="v-api2-estado" aria-live="polite">
          {estado === 'enviando' && (
            <span className="v-cargando">
              <span className="v-punto-animado" aria-hidden="true" /> Simulando la llamada…
            </span>
          )}
        </span>
      </div>
    </>
  );
}

function Fila({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="v-api2-fila">
      <span className="v-api2-rotulo">{titulo}</span>
      <div>{children}</div>
    </div>
  );
}
