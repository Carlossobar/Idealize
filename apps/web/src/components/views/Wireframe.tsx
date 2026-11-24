import type { ReactNode } from 'react';
import type { Screen } from '@idealize/schemas';

export type Device = 'movil' | 'tablet' | 'desktop';
type Block = Screen['blocks'][number];

/**
 * Wireframe de una pantalla a partir de sus bloques (A4).
 *
 * El contrato describe estructura, no estilo: cada `kind` se dibuja con un
 * componente propio y neutro, en el color del producto que se diseña (no en
 * el de Idealize), y se acomoda al ancho del dispositivo. Los bloques que
 * aparecen como hijos de otro se dibujan dentro de su padre.
 */
export function Wireframe({ screen, device, appName }: { screen: Screen; device: Device; appName: string }) {
  const porId = new Map(screen.blocks.map((b) => [b.id, b]));
  const hijos = new Set(screen.blocks.flatMap((b) => b.children));
  const raiz = screen.blocks.filter((b) => !hijos.has(b.id));

  const dibujar = (b: Block, profundidad: number, visitados: Set<string>): ReactNode => {
    if (visitados.has(b.id) || profundidad > 4) return null;
    const siguiente = new Set(visitados).add(b.id);
    const internos = b.children
      .map((id) => porId.get(id))
      .filter((x): x is Block => x !== undefined)
      .map((h) => dibujar(h, profundidad + 1, siguiente));
    return (
      <BlockView key={b.id} block={b} device={device}>
        {internos}
      </BlockView>
    );
  };

  return (
    <div className={`v-wf v-wf--${device}`}>
      <div className="v-wf-app">
        <span className="v-wf-marca" aria-hidden="true" />
        <span className="v-wf-app-nombre">{appName}</span>
        <span className="v-wf-avatar" aria-hidden="true" />
      </div>
      <p className="v-wf-titulo">{screen.name}</p>
      <div className="v-wf-cuerpo">{raiz.map((b) => dibujar(b, 0, new Set()))}</div>
    </div>
  );
}

const Barra = ({ ancho = 100, fuerte = false }: { ancho?: number; fuerte?: boolean }) => (
  <span className={`v-wf-barra${fuerte ? ' v-wf-barra--fuerte' : ''}`} style={{ width: `${ancho}%` }} />
);

function BlockView({ block, device, children }: { block: Block; device: Device; children: ReactNode }) {
  const angosto = device === 'movil';
  const etiqueta = <span className="v-wf-etiqueta">{block.label}</span>;
  const tieneHijos = Array.isArray(children) ? children.some(Boolean) : Boolean(children);

  switch (block.kind) {
    case 'encabezado':
      return (
        <div className="v-wf-bloque v-wf-encabezado">
          <div>
            <span className="v-wf-h">{block.label}</span>
            <Barra ancho={45} />
          </div>
          {tieneHijos && <div className="v-wf-acciones">{children}</div>}
        </div>
      );
    case 'navegacion':
      return (
        <nav className="v-wf-bloque v-wf-nav" aria-label={block.label}>
          <span className="v-wf-pestana v-activa">{block.label}</span>
          {Array.from({ length: angosto ? 2 : 3 }, (_, i) => (
            <span key={i} className="v-wf-pestana">
              <Barra ancho={70} />
            </span>
          ))}
          {children}
        </nav>
      );
    case 'formulario':
      return (
        <div className="v-wf-bloque v-wf-form">
          {etiqueta}
          {[0, 1, 2].map((i) => (
            <span key={i} className="v-wf-campo">
              <Barra ancho={30 + i * 8} />
              <span className="v-wf-input" />
            </span>
          ))}
          {children}
        </div>
      );
    case 'tabla': {
      const columnas = angosto ? 2 : device === 'tablet' ? 3 : 4;
      return (
        <div className="v-wf-bloque v-wf-tabla" style={{ ['--v-cols' as string]: columnas }}>
          {etiqueta}
          <div className="v-wf-fila v-wf-fila--cabecera">
            {Array.from({ length: columnas }, (_, i) => (
              <Barra key={i} ancho={60} fuerte />
            ))}
          </div>
          {[0, 1, 2, 3].map((f) => (
            <div key={f} className={`v-wf-fila${f === 1 ? ' v-wf-fila--destacada' : ''}`}>
              {Array.from({ length: columnas }, (_, i) => (
                <Barra key={i} ancho={40 + ((f * 13 + i * 17) % 50)} />
              ))}
            </div>
          ))}
          {children}
        </div>
      );
    }
    case 'lista':
      return (
        <div className="v-wf-bloque v-wf-lista">
          {etiqueta}
          {[0, 1, 2].map((i) => (
            <div key={i} className={`v-wf-item${i === 0 ? ' v-wf-item--destacado' : ''}`}>
              <span className="v-wf-miniatura" />
              <span className="v-wf-item-texto">
                <Barra ancho={55 + i * 10} fuerte />
                <Barra ancho={35 + i * 12} />
              </span>
            </div>
          ))}
          {children}
        </div>
      );
    case 'tarjeta':
      return (
        <div className="v-wf-bloque v-wf-tarjeta">
          <span className="v-wf-imagen" />
          <span className="v-wf-tarjeta-texto">
            <span className="v-wf-h v-wf-h--chico">{block.label}</span>
            <Barra ancho={70} />
            <Barra ancho={40} />
          </span>
          {children}
        </div>
      );
    case 'boton':
      return (
        <span className="v-wf-boton" role="presentation">
          {block.label}
        </span>
      );
    case 'texto':
      return (
        <div className="v-wf-bloque v-wf-texto">
          <span className="v-wf-parrafo">{block.label}</span>
          <Barra ancho={90} />
          <Barra ancho={65} />
          {children}
        </div>
      );
    case 'grafico':
      return (
        <div className="v-wf-bloque v-wf-grafico">
          {etiqueta}
          <svg viewBox="0 0 120 48" preserveAspectRatio="none" aria-hidden="true">
            {[18, 30, 22, 38, 28, 44, 34].map((h, i) => (
              <rect key={i} x={4 + i * 16.5} y={48 - h} width="10" height={h} rx="2" />
            ))}
          </svg>
          {children}
        </div>
      );
    case 'modal':
      return (
        <div className="v-wf-bloque v-wf-modal">
          <div className="v-wf-modal-caja">
            <span className="v-wf-h v-wf-h--chico">{block.label}</span>
            <Barra ancho={80} />
            <Barra ancho={55} />
            {children}
          </div>
        </div>
      );
    case 'metricas':
      return (
        <div className="v-wf-bloque v-wf-metricas">
          {(block.metrics.length > 0 ? block.metrics.map((m) => m.label) : [block.label]).slice(0, 4).map((m) => (
            <span key={m} className="v-wf-metrica">
              <span className="v-wf-h">{'—'}</span>
              <span className="v-wf-etiqueta">{m}</span>
            </span>
          ))}
          {children}
        </div>
      );
    case 'fichas':
      return (
        <div className={`v-wf-bloque v-wf-fichas${angosto ? ' v-wf-fichas--angosto' : ''}`}>
          {etiqueta}
          {Array.from({ length: Math.max(2, Math.min(6, block.cards.length || 3)) }, (_, i) => (
            <span key={i} className="v-wf-ficha">
              <span className="v-wf-imagen" />
              <Barra ancho={70} fuerte />
              <Barra ancho={45} />
            </span>
          ))}
          {children}
        </div>
      );
    default:
      return <div className="v-wf-bloque">{etiqueta}</div>;
  }
}
