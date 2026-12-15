import { useMemo, useState, type CSSProperties } from 'react';
import { dataModelToMermaid, type Attribute, type DataModel, type Entity } from '@idealize/schemas';
import { generateDdl } from './ddl';
import { ROW_HEIGHT, endMarker, layoutDataModel, type CardBox, type ErEdge } from './er-layout';
import { Icon, type IconName } from './icons';
import { CodeBlock, Segmented } from './shared';
import { useZoomPan } from './useZoomPan';
import './views.css';

type Pestana = 'diagrama' | 'sql' | 'mermaid';

const tipoDe = (a: Attribute) => `${a.typeParams ? `${a.type}(${a.typeParams})` : a.type}${a.nullable ? '?' : ''}`;

/**
 * Modelo de datos como diagrama entidad-relación (desktop-04): tarjetas de
 * tabla unidas por conectores con pata de gallo, más el mismo modelo en SQL y
 * en Mermaid para quien prefiere leerlo como texto.
 */
export function DataModelDiagram({ value }: { value: DataModel }) {
  const [pestana, setPestana] = useState<Pestana>('diagrama');
  const sql = useMemo(() => generateDdl(value), [value]);
  const mermaid = useMemo(() => dataModelToMermaid(value), [value]);

  return (
    <section className="v-raiz v-er" aria-label="Modelo de datos">
      <div className="v-er-barra">
        <Segmented<Pestana>
          label="Vista del modelo"
          value={pestana}
          onChange={setPestana}
          options={[
            { value: 'diagrama', label: 'Diagrama', icon: 'diagrama' },
            { value: 'sql', label: 'SQL', icon: 'codigo' },
            { value: 'mermaid', label: 'Mermaid', icon: 'mermaid' },
          ]}
          dark
        />
        <p className="v-contador" aria-label="Resumen del modelo">
          <span>
            <strong>{value.entities.length}</strong> tablas
          </span>
          <span>
            <strong>{value.relationships.length}</strong> relaciones
          </span>
          <span>
            <strong>{value.indexes.length}</strong> índices
          </span>
        </p>
      </div>

      {pestana === 'diagrama' && <ErCanvas value={value} />}
      {pestana === 'sql' && <CodeBlock code={sql} label="DDL para Postgres" />}
      {pestana === 'mermaid' && <CodeBlock code={mermaid} label="erDiagram de Mermaid" />}

      {pestana === 'diagrama' && <MobileList value={value} />}
    </section>
  );
}

/** Alto que ocupa la leyenda (abajo a la izquierda), para que no tape tablas. */
const LEYENDA_ALTO = 190;

function ErCanvas({ value }: { value: DataModel }) {
  const layout = useMemo(() => layoutDataModel(value), [value]);
  const { viewport, transform, transition, scale, zoomIn, zoomOut, fit, handlers } = useZoomPan(layout.width, layout.height, { top: 28, reserveBottom: LEYENDA_ALTO });
  const [resaltada, setResaltada] = useState<string | null>(null);
  const [elegida, setElegida] = useState<string | null>(null);
  const [pantallaCompleta, setPantallaCompleta] = useState(false);

  const toca = (e: ErEdge, id: string | null) =>
    id !== null && (e.relationship.fromEntityId === id || e.relationship.toEntityId === id);
  const foco = resaltada ?? elegida;
  const detalle = layout.cards.find((c) => c.entity.id === elegida) ?? null;

  return (
    <div
      className={`v-er-lienzo${pantallaCompleta ? ' v-er-lienzo--completo' : ''}`}
      // El lienzo crece con el diagrama (más el aire para la leyenda): con alto
      // fijo, un modelo de tres tablas quedaba flotando en medio de un vacío.
      style={{ '--er-alto': `${Math.round(Math.min(820, Math.max(420, layout.height + 28 + LEYENDA_ALTO)))}px` } as CSSProperties}
    >
      <div
        ref={viewport}
        className="v-er-visor"
        tabIndex={0}
        role="application"
        aria-roledescription="diagrama"
        aria-label="Diagrama entidad-relación. Arrastra o usa las flechas para moverte; pellizca, usa Ctrl o ⌘ con la rueda, doble clic o más y menos para acercar."
        {...handlers}
      >
        <div className="v-er-plano" style={{ width: layout.width, height: layout.height, transform, transition }}>
          <svg className="v-er-lineas" width={layout.width} height={layout.height} aria-hidden="true">
            {layout.edges.map((e) => {
              const activa = toca(e, foco);
              const clase = `v-er-arista${e.audit ? ' v-er-arista--auditoria' : ''}${activa ? ' v-activa' : ''}${foco && !activa ? ' v-tenue' : ''}`;
              return (
                <g key={e.relationship.id} className={clase}>
                  <path d={e.path} fill="none" />
                  <path d={endMarker(e.from, e.manyAtFrom)} fill="none" />
                  <path d={endMarker(e.to, e.manyAtTo)} fill="none" />
                </g>
              );
            })}
          </svg>
          {layout.edges
            .filter((e) => !e.audit)
            .map((e) => (
              <span
                key={e.relationship.id}
                className={`v-er-etiqueta${foco && !toca(e, foco) ? ' v-tenue' : ''}`}
                style={{ left: e.label.x, top: e.label.y }}
                title={e.relationship.description}
              >
                <strong>{e.relationship.cardinality}</strong>{' '}
                <span className={e.relationship.onDelete === 'cascade' ? 'v-peligro' : ''}>{e.relationship.onDelete}</span>
              </span>
            ))}
          {layout.cards.map((c) => (
            <TableCard
              key={c.entity.id}
              card={c}
              value={value}
              activa={foco === c.entity.id}
              tenue={foco !== null && foco !== c.entity.id && !relacionadas(value, foco).has(c.entity.id)}
              onHover={setResaltada}
              onSelect={(id) => setElegida((actual) => (actual === id ? null : id))}
            />
          ))}
        </div>
      </div>

      <Legend />

      <div className="v-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={zoomOut} aria-label="Alejar">
          <Icon name="menos" size={14} />
        </button>
        <span aria-live="polite">{Math.round(scale * 100)}%</span>
        <button type="button" onClick={zoomIn} aria-label="Acercar">
          <Icon name="mas" size={14} />
        </button>
        <button type="button" onClick={fit} aria-label="Ajustar a la vista">
          <Icon name="ajustar" size={14} />
        </button>
      </div>

      <button
        type="button"
        className="v-er-ver"
        onClick={() => setPantallaCompleta((v) => !v)}
        aria-pressed={pantallaCompleta}
      >
        <Icon name={pantallaCompleta ? 'cerrar' : 'expandir'} size={14} />
        {pantallaCompleta ? 'Cerrar' : 'Ver diagrama'}
      </button>

      {detalle && <TableDetail card={detalle} onClose={() => setElegida(null)} />}
    </div>
  );
}

function relacionadas(value: DataModel, id: string): Set<string> {
  const ids = new Set<string>();
  for (const r of value.relationships) {
    if (r.fromEntityId === id) ids.add(r.toEntityId);
    if (r.toEntityId === id) ids.add(r.fromEntityId);
  }
  return ids;
}

function iconoDe(entity: Entity, attribute: Attribute, foraneas: Set<string>): IconName | null {
  if (entity.primaryKey.includes(attribute.id)) return 'llave';
  if (foraneas.has(attribute.id)) return 'enlace';
  if (attribute.unique) return 'unico';
  return null;
}

function TableCard({
  card,
  value,
  activa,
  tenue,
  onHover,
  onSelect,
}: {
  card: CardBox;
  value: DataModel;
  activa: boolean;
  tenue: boolean;
  onHover(id: string | null): void;
  onSelect(id: string): void;
}) {
  const { entity } = card;
  const foraneas = new Set(
    value.relationships
      .filter((r) => r.fromEntityId === entity.id && r.foreignKeyAttributeId)
      .map((r) => r.foreignKeyAttributeId!),
  );
  return (
    <button
      type="button"
      data-no-pan
      className={`v-er-tabla${activa ? ' v-activa' : ''}${tenue ? ' v-tenue' : ''}`}
      style={{ left: card.x, top: card.y, width: card.width, height: card.height }}
      onMouseEnter={() => onHover(entity.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(entity.id)}
      onBlur={() => onHover(null)}
      onClick={() => onSelect(entity.id)}
      aria-label={`Tabla ${entity.tableName}: ${entity.name}, ${entity.attributes.length} columnas`}
    >
      <span className="v-er-cabecera">
        <Icon name="tabla" size={16} />
        <span>
          <span className="v-er-nombre">{entity.tableName}</span>
          <span className="v-er-sub">{entity.name}</span>
        </span>
      </span>
      {entity.attributes.map((a) => {
        const icono = iconoDe(entity, a, foraneas);
        const pk = entity.primaryKey.includes(a.id);
        return (
          <span key={a.id} className="v-er-fila" style={{ height: ROW_HEIGHT }}>
            <span className={`v-er-icono${pk ? ' v-er-icono--pk' : ''}`}>{icono && <Icon name={icono} size={13} />}</span>
            <span className={`v-er-columna${pk ? ' v-fuerte' : ''}`}>{a.name}</span>
            <span className="v-er-tipo">{tipoDe(a)}</span>
          </span>
        );
      })}
    </button>
  );
}

function TableDetail({ card, onClose }: { card: CardBox; onClose(): void }) {
  const { entity } = card;
  return (
    <aside className="v-er-detalle" data-no-pan aria-label={`Detalle de ${entity.tableName}`}>
      <div className="v-er-detalle-cabecera">
        <div>
          <p className="v-mono v-fuerte">{entity.tableName}</p>
          <p className="v-apagado">{entity.description}</p>
        </div>
        <button type="button" className="v-icono-boton" onClick={onClose} aria-label="Cerrar detalle">
          <Icon name="cerrar" size={14} />
        </button>
      </div>
      <dl>
        {entity.attributes.map((a) => (
          <div key={a.id}>
            <dt>
              <span className="v-mono">{a.name}</span> <span className="v-er-tipo">{tipoDe(a)}</span>
            </dt>
            <dd>
              {a.description}
              {a.enumValues.length > 0 && <span className="v-apagado"> · {a.enumValues.join(' | ')}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

function Legend() {
  const items: [IconName, string][] = [
    ['llave', 'Clave primaria'],
    ['enlace', 'Clave foránea'],
    ['unico', 'Valor único'],
    ['relacion', 'Relación de negocio'],
    ['reloj', 'Trazabilidad (quién y cuándo)'],
  ];
  return (
    <div className="v-leyenda" aria-label="Leyenda">
      <p className="v-ceja">Leyenda</p>
      <ul>
        {items.map(([icono, texto]) => (
          <li key={texto}>
            <Icon name={icono} size={13} />
            {texto}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** En pantallas angostas el diagrama se resume en tarjetas con sus relaciones (movil-04). */
function MobileList({ value }: { value: DataModel }) {
  const nombre = new Map(value.entities.map((e) => [e.id, e.tableName]));
  return (
    <ul className="v-er-lista" aria-label="Tablas del modelo">
      {value.entities.map((e) => {
        const salientes = value.relationships.filter((r) => r.fromEntityId === e.id && r.toEntityId !== e.id);
        return (
          <li key={e.id}>
            <div className="v-er-lista-cabecera">
              <Icon name="tabla" size={16} />
              <span className="v-mono v-fuerte">{e.tableName}</span>
              <span className="v-apagado">{e.attributes.length} columnas</span>
            </div>
            {salientes.length > 0 && (
              <div className="v-chips">
                {salientes.map((r) => (
                  <span key={r.id} className="v-chip v-mono">
                    <strong>{r.cardinality}</strong> → {nombre.get(r.toEntityId) ?? r.toEntityId}
                  </span>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
