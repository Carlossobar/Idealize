import { DataModel, DiscoveryOutput, type StageId } from '@idealize/schemas';

/**
 * Lo que el agente propone, presentado para que una persona lo pueda revisar.
 *
 * A1 entrega problema, usuarios y alcance de una vez, pero cada uno tiene su
 * gate: se muestra la parte de la etapa en curso y el resto queda plegado. Si
 * el contenido no valida contra su esquema (o la etapa no tiene vista propia
 * todavía), se muestra el JSON tal cual: nunca se esconde lo que se aprueba.
 */
export function CandidateView({ stage, candidate }: { stage: StageId; candidate: unknown }) {
  if (stage === 'problem-definition' || stage === 'target-users' || stage === 'mvp-scope') {
    const discovery = DiscoveryOutput.safeParse(candidate);
    if (discovery.success) return <DiscoveryView stage={stage} value={discovery.data} />;
  }
  if (stage === 'data-model') {
    const modelo = DataModel.safeParse(candidate);
    if (modelo.success) return <DataModelView value={modelo.data} />;
  }
  return <pre className="json">{JSON.stringify(candidate, null, 2)}</pre>;
}

function DiscoveryView({ stage, value }: { stage: StageId; value: DiscoveryOutput }) {
  const problema = (
    <section>
      <h4>Problema</h4>
      <p className="destacado">{value.problem.statement}</p>
      <p>{value.problem.context}</p>
      {value.problem.currentWorkarounds.length > 0 && (
        <>
          <h5>Cómo se resuelve hoy</h5>
          <ul>
            {value.problem.currentWorkarounds.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </>
      )}
      <h5>Métricas de éxito</h5>
      <ul>
        {value.problem.successMetrics.map((m) => (
          <li key={m.id}>
            {m.metric}: <strong>{m.target}</strong>
          </li>
        ))}
      </ul>
      {value.problem.outOfScope.length > 0 && (
        <>
          <h5>Fuera de alcance</h5>
          <ul>
            {value.problem.outOfScope.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );

  const usuarios = (
    <section>
      <h4>Usuarios objetivo</h4>
      <div className="personas">
        {value.targetUsers.personas.map((p) => (
          <article key={p.id} className="persona">
            <h5>
              {p.name}
              {p.id === value.targetUsers.primaryPersonaId && <span className="etiqueta">principal</span>}
            </h5>
            <p className="ayuda">Rol: {p.role} · Manejo técnico: {p.technicalProficiency}</p>
            <ul>
              {p.goals.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );

  const alcance = (
    <section>
      <h4>Recorrido principal</h4>
      <ol>
        {value.mvpScope.primaryJourney.map((paso) => (
          <li key={paso.order}>
            <strong>{paso.action}</strong> → {paso.systemResponse}
          </li>
        ))}
      </ol>
      <h5>Incluido en el MVP</h5>
      <ul>
        {value.mvpScope.includedCapabilities.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <h5>Supuestos que conviene confirmar</h5>
      <ul className="supuestos">
        {value.mvpScope.assumptions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
      <h5>Requisitos</h5>
      <ul>
        {value.requirements.map((r) => (
          <li key={r.id}>
            <span className={`etiqueta prioridad-${r.priority}`}>{r.priority}</span> {r.statement}
          </li>
        ))}
      </ul>
    </section>
  );

  const porEtapa = { 'problem-definition': problema, 'target-users': usuarios, 'mvp-scope': alcance } as const;
  const actual = porEtapa[stage as keyof typeof porEtapa];
  const resto = Object.entries(porEtapa).filter(([s]) => s !== stage);

  return (
    <div className="candidato">
      {actual}
      <details>
        <summary>Ver el resto del Discovery</summary>
        {resto.map(([s, vista]) => (
          <div key={s}>{vista}</div>
        ))}
      </details>
    </div>
  );
}

function DataModelView({ value }: { value: DataModel }) {
  const tipo = (a: DataModel['entities'][number]['attributes'][number]) =>
    a.typeParams ? `${a.type}(${a.typeParams})` : a.type;

  return (
    <div className="candidato">
      {value.entities.map((e) => (
        <section key={e.id} className="entidad">
          <h4>
            {e.name} <code>{e.tableName}</code>
          </h4>
          <p className="ayuda">{e.description}</p>
          <table>
            <thead>
              <tr>
                <th>Columna</th>
                <th>Tipo</th>
                <th>Nulable</th>
                <th>Descripción</th>
              </tr>
            </thead>
            <tbody>
              {e.attributes.map((a) => (
                <tr key={a.id}>
                  <td>
                    <code>{a.name}</code>
                    {e.primaryKey.includes(a.id) && <span className="etiqueta">PK</span>}
                    {a.unique && <span className="etiqueta">único</span>}
                  </td>
                  <td>
                    <code>{tipo(a)}</code>
                    {a.enumValues.length > 0 && <small className="ayuda"> {a.enumValues.join(' | ')}</small>}
                  </td>
                  <td>{a.nullable ? 'sí' : 'no'}</td>
                  <td>{a.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {value.relationships.length > 0 && (
        <section>
          <h4>Relaciones</h4>
          <ul>
            {value.relationships.map((r) => (
              <li key={r.id}>
                <code>{r.fromEntityId}</code> {r.cardinality} <code>{r.toEntityId}</code> — {r.description}{' '}
                <span className="ayuda">(al borrar: {r.onDelete})</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {value.indexes.length > 0 && (
        <section>
          <h4>Índices</h4>
          <ul>
            {value.indexes.map((i) => (
              <li key={i.id}>
                <code>{i.entityId}</code> ({i.attributeIds.join(', ')}){i.unique && ' único'} — {i.rationale}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
