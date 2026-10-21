import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApiSpec, DataModel, Endpoint } from '@idealize/schemas';
import { groupByResource, matchJourney, statusText, type JourneyStep } from './api-journey';
import { Icon } from './icons';
import { Chip, Eyebrow, MethodBadge, prettyShape } from './shared';
import './views.css';

export type { JourneyStep } from './api-journey';

/**
 * La API presentada como un recorrido (desktop-05): una línea de metro con
 * los pasos del usuario y el endpoint que hace posible cada uno, las rutas
 * agrupadas por recurso y un playground que muestra petición, respuesta y
 * errores de la ruta elegida.
 */
export function ApiExplorer({
  value,
  journey,
  dataModel,
}: {
  value: ApiSpec;
  journey?: JourneyStep[];
  dataModel?: DataModel;
}) {
  const estaciones = useMemo(
    () => (journey && journey.length > 0 ? matchJourney(journey, value, dataModel) : []),
    [journey, value, dataModel],
  );
  const grupos = useMemo(() => groupByResource(value), [value]);
  const [elegidoId, setElegidoId] = useState<string>(
    estaciones.find((s) => s.endpoint)?.endpoint?.id ?? value.endpoints[0]?.id ?? '',
  );
  const elegido = value.endpoints.find((e) => e.id === elegidoId) ?? value.endpoints[0] ?? null;
  const nombreEntidad = new Map((dataModel?.entities ?? []).map((e) => [e.id, e.tableName]));

  return (
    <section className="v-raiz v-api" aria-label="Diseño de la API">
      <div className="v-api-principal">
        {estaciones.length > 0 && (
          <JourneyLine stations={estaciones} selectedId={elegido?.id ?? null} onSelect={setElegidoId} />
        )}

        <div className="v-api-recursos">
          {grupos.map((g) => (
            <section key={g.resource} className="v-api-recurso" aria-label={`Recurso ${g.resource}`}>
              <h4 className="v-api-recurso-titulo">
                <Icon name="carpeta" size={15} />
                <span>{g.resource}</span>
                <span className="v-apagado">{g.endpoints.length}</span>
              </h4>
              <ul>
                {g.endpoints.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={`v-api-tarjeta${elegido?.id === e.id ? ' v-activa' : ''}`}
                      aria-pressed={elegido?.id === e.id}
                      onClick={() => setElegidoId(e.id)}
                    >
                      <MethodBadge method={e.method} size="chico" />
                      <span className="v-mono v-api-ruta">{e.path}</span>
                      <span className="v-api-resumen">{e.summary}</span>
                      {e.allowedRoles.length > 0 ? (
                        <span className="v-chips">
                          {e.allowedRoles.map((r) => (
                            <span key={r} className="v-chip v-chip--suave">
                              {r}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="v-chips">
                          <span className="v-chip v-chip--suave">público</span>
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>

      {elegido && <Playground key={elegido.id} endpoint={elegido} basePath={value.basePath} entityName={nombreEntidad} />}
    </section>
  );
}

function JourneyLine({
  stations,
  selectedId,
  onSelect,
}: {
  stations: ReturnType<typeof matchJourney>;
  selectedId: string | null;
  onSelect(id: string): void;
}) {
  const llamadas = stations.filter((s) => s.endpoint).length;
  return (
    <section className="v-metro" aria-label="Línea del recorrido">
      <div className="v-metro-cabecera">
        <div>
          <h4>Línea del recorrido</h4>
          <p>Cada estación es un paso del recorrido principal y el endpoint que lo hace posible.</p>
        </div>
        <p className="v-mono v-metro-cuenta">
          {stations.length} estaciones · {llamadas} con endpoint
        </p>
      </div>
      <ol className="v-metro-linea" style={{ ['--v-estaciones' as string]: stations.length }}>
        {stations.map(({ step, endpoint }, i) => {
          const activa = endpoint !== null && endpoint.id === selectedId;
          return (
            <li key={step.order} className={`v-metro-estacion${activa ? ' v-activa' : ''}`}>
              <span className="v-metro-punto" aria-hidden="true">
                {i + 1}
              </span>
              <span className="v-metro-paso">{step.action}</span>
              {endpoint ? (
                <button
                  type="button"
                  className="v-metro-endpoint"
                  aria-pressed={activa}
                  aria-label={`Probar ${endpoint.method} ${endpoint.path}`}
                  onClick={() => onSelect(endpoint.id)}
                >
                  <MethodBadge method={endpoint.method} size="chico" />
                  <span className="v-mono">{endpoint.path}</span>
                </button>
              ) : (
                <span className="v-metro-sin">sin endpoint propio</span>
              )}
            </li>
          );
        })}
      </ol>
      <p className="v-metro-pista">
        <Icon name="flecha" size={13} /> Toca una estación para probar su endpoint.
      </p>
    </section>
  );
}

type Estado = 'listo' | 'enviando' | 'respondido';

function Playground({
  endpoint,
  basePath,
  entityName,
}: {
  endpoint: Endpoint;
  basePath: string;
  entityName: Map<string, string>;
}) {
  const [estado, setEstado] = useState<Estado>('listo');
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (temporizador.current) clearTimeout(temporizador.current);
  }, []);

  const exito = endpoint.responses.filter((r) => r.status < 300).sort((a, b) => a.status - b.status)[0] ?? null;
  const errores = endpoint.responses.filter((r) => r.status >= 400).sort((a, b) => a.status - b.status);
  const peticion = prettyShape(endpoint.requestBodyShape);
  const respuesta = exito ? prettyShape(exito.bodyShape) : null;

  const enviar = () => {
    setEstado('enviando');
    temporizador.current = setTimeout(() => setEstado('respondido'), 650);
  };

  return (
    <aside className="v-playground" aria-label={`Playground de ${endpoint.method} ${endpoint.path}`}>
      <Eyebrow icon="matraz" accent>
        Playground
      </Eyebrow>
      <div className="v-playground-barra">
        <MethodBadge method={endpoint.method} />
        <span className="v-mono v-playground-ruta" title={`${basePath}${endpoint.path}`}>
          {endpoint.path}
        </span>
        <button type="button" className="v-boton-oscuro" onClick={enviar} disabled={estado === 'enviando'}>
          {estado === 'enviando' ? 'Enviando…' : 'Enviar'}
          <Icon name="enviar" size={12} />
        </button>
      </div>
      <p className="v-playground-resumen">{endpoint.summary}</p>

      {endpoint.params.length > 0 && (
        <>
          <Eyebrow>Parámetros</Eyebrow>
          <ul className="v-params">
            {endpoint.params.map((p) => (
              <li key={`${p.in}-${p.name}`}>
                <span className="v-mono v-fuerte">{p.name}</span>
                <span className="v-chip v-chip--suave">{p.in}</span>
                <span className="v-mono v-apagado">
                  {p.type}
                  {p.required ? '' : '?'}
                </span>
                <span className="v-params-desc">{p.description}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <Eyebrow>Petición</Eyebrow>
      <pre className="v-json" tabIndex={0} aria-label="Cuerpo de la petición">
        <code>{peticion ?? 'Sin cuerpo'}</code>
      </pre>

      <div className="v-playground-estado" aria-live="polite">
        {estado === 'enviando' && (
          <span className="v-cargando">
            <span className="v-punto-animado" aria-hidden="true" /> Simulando la llamada…
          </span>
        )}
        {estado === 'respondido' && exito && (
          <>
            <span className="v-estado-ok">
              <span className="v-punto" aria-hidden="true" />
              {exito.status} {statusText(exito.status)}
            </span>
            <span className="v-chip v-chip--suave">simulado</span>
          </>
        )}
        {estado === 'respondido' && !exito && <span className="v-apagado">El endpoint no declara una respuesta exitosa.</span>}
        {estado === 'listo' && <span className="v-apagado">Respuesta simulada a partir de lo que declara el contrato.</span>}
      </div>

      {estado === 'respondido' && exito && (
        <>
          <Eyebrow>Respuesta</Eyebrow>
          <p className="v-apagado v-chico">{exito.description}</p>
          <pre className="v-json" tabIndex={0} aria-label="Cuerpo de la respuesta">
            <code>{respuesta ?? 'Sin cuerpo'}</code>
          </pre>
        </>
      )}

      {errores.length > 0 && (
        <>
          <Eyebrow>Cuando algo sale mal</Eyebrow>
          <ul className="v-errores">
            {errores.map((r) => (
              <li key={r.status}>
                <span className="v-error-codigo">{r.status}</span>
                <span>{r.description}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {(endpoint.authorizationRule || endpoint.touchesEntityIds.length > 0) && (
        <dl className="v-ficha">
          {endpoint.authorizationRule && (
            <div>
              <dt>Autorización</dt>
              <dd>{endpoint.authorizationRule}</dd>
            </div>
          )}
          <div>
            <dt>Roles</dt>
            <dd className="v-chips">
              {endpoint.allowedRoles.length > 0
                ? endpoint.allowedRoles.map((r) => <Chip key={r} icon="persona">{r}</Chip>)
                : <Chip>público</Chip>}
            </dd>
          </div>
          {endpoint.touchesEntityIds.length > 0 && (
            <div>
              <dt>Toca</dt>
              <dd className="v-chips">
                {endpoint.touchesEntityIds.map((id) => (
                  <Chip key={id} icon="tabla">
                    {entityName.get(id) ?? id}
                  </Chip>
                ))}
              </dd>
            </div>
          )}
        </dl>
      )}
    </aside>
  );
}
