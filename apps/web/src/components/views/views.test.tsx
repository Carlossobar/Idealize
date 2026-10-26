import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ArchitectureDecision } from '@idealize/schemas';
import { ApiExplorer, ArchitectureDiagram, DataModelDiagram, ScreensGallery } from './index';
import {
  apiRotacion,
  arquitecturaRotacion,
  dataModelColaciones,
  dataModelRotacion,
  discoveryRotacion,
  uxRotacion,
} from './fixtures.test-helper';

describe('DataModelDiagram', () => {
  it('dibuja una tarjeta por tabla y cambia a SQL y a Mermaid', async () => {
    const usuario = userEvent.setup();
    render(<DataModelDiagram value={dataModelColaciones()} />);

    expect(screen.getByLabelText('Resumen del modelo')).toHaveTextContent('4 tablas8 relaciones');
    const diagrama = screen.getByRole('application');
    for (const tabla of ['pedido', 'opcion_menu', 'dia_servicio', 'colaborador']) {
      expect(within(diagrama).getByRole('button', { name: new RegExp(`^Tabla ${tabla}:`) })).toBeInTheDocument();
    }

    await usuario.click(within(diagrama).getByRole('button', { name: /^Tabla pedido:/ }));
    expect(screen.getByRole('complementary', { name: 'Detalle de pedido' })).toBeInTheDocument();

    await usuario.click(screen.getByRole('tab', { name: 'SQL' }));
    expect(screen.getByLabelText('DDL para Postgres')).toHaveTextContent('CREATE TABLE pedido');

    await usuario.click(screen.getByRole('tab', { name: 'Mermaid' }));
    expect(screen.getByLabelText('erDiagram de Mermaid')).toHaveTextContent('erDiagram');
  });

  it('cambia el zoom con los controles', async () => {
    const usuario = userEvent.setup();
    render(<DataModelDiagram value={dataModelColaciones()} />);
    const zoom = screen.getByRole('group', { name: 'Zoom' });
    expect(zoom).toHaveTextContent('100%');
    await usuario.click(screen.getByRole('button', { name: 'Acercar' }));
    expect(zoom).toHaveTextContent('115%');
  });
});

describe('ApiExplorer', () => {
  it('arma la línea del recorrido y prueba el endpoint elegido en el playground', () => {
    vi.useFakeTimers();
    try {
      render(
        <ApiExplorer
          value={apiRotacion()}
          journey={discoveryRotacion().mvpScope.primaryJourney}
          dataModel={dataModelRotacion()}
        />,
      );
      const linea = screen.getByRole('region', { name: 'Línea del recorrido' });
      expect(within(linea).getAllByRole('listitem')).toHaveLength(4);

      fireEvent.click(within(linea).getByRole('button', { name: 'Probar PUT /rotaciones/{rotacionId}/turnos/{turnoId}' }));
      const playground = screen.getByRole('complementary', { name: /Playground de PUT/ });
      expect(within(playground).getByText(/agenteId/)).toBeInTheDocument();
      expect(within(playground).getByText('409')).toBeInTheDocument();

      fireEvent.click(within(playground).getByRole('button', { name: /Enviar/ }));
      expect(playground).toHaveTextContent('Simulando la llamada');
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(playground).toHaveTextContent('200 OK');
      expect(playground).toHaveTextContent('simulado');
    } finally {
      vi.useRealTimers();
    }
  });

  it('funciona sin recorrido: agrupa por recurso y elige el primer endpoint', () => {
    render(<ApiExplorer value={apiRotacion()} />);
    expect(screen.queryByRole('region', { name: 'Línea del recorrido' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Recurso rotaciones' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Playground de GET /rotaciones' })).toBeInTheDocument();
  });
});

describe('ScreensGallery', () => {
  it('muestra la pantalla elegida en los tres formatos y su ficha', async () => {
    const usuario = userEvent.setup();
    render(<ScreensGallery value={uxRotacion()} apiSpec={apiRotacion()} dataModel={dataModelRotacion()} />);

    const lista = screen.getByRole('complementary', { name: 'Lista de pantallas' });
    expect(within(lista).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('img', { name: /Calendario de turnos en escritorio, tablet y móvil/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Calendario de turnos/ })).toHaveTextContent('/turnos');

    await usuario.click(within(lista).getByRole('button', { name: /Nueva rotación/ }));
    expect(screen.getByRole('heading', { name: /Nueva rotación/ })).toBeInTheDocument();

    await usuario.click(screen.getByRole('tab', { name: 'Móvil' }));
    expect(screen.getByRole('img', { name: 'Wireframe de Nueva rotación en movil' })).toBeInTheDocument();
  });

  it('abre y cierra el mapa de navegación', async () => {
    const usuario = userEvent.setup();
    render(<ScreensGallery value={uxRotacion()} />);
    await usuario.click(screen.getByRole('button', { name: /Ver mapa de navegación/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Mapa de navegación' });
    expect(within(dialogo).getAllByRole('button', { name: /^Ir a / })).toHaveLength(3);
    await usuario.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('ArchitectureDiagram', () => {
  it('dibuja zonas, componentes y flujos, y explica el ajuste', () => {
    render(<ArchitectureDiagram value={arquitecturaRotacion()} />);
    const diagrama = screen.getByRole('group', { name: /Diagrama de la arquitectura Cliente-Servidor Desacoplado/ });
    expect(diagrama).toHaveTextContent('EXTERNO');
    expect(diagrama).toHaveTextContent('CÓMPUTO');
    expect(diagrama).toHaveTextContent('/api JSON');
    expect(screen.getByText('88')).toBeInTheDocument();
    const porque = screen.getByRole('complementary', { name: 'Por qué esta arquitectura' });
    expect(within(porque).getAllByRole('meter')).toHaveLength(6);
    expect(porque).toHaveTextContent('Arquitectura de Microservicios');
    expect(screen.queryByText(/no declara cómo se conectan/)).not.toBeInTheDocument();
  });

  it('con un artefacto antiguo, sin conexiones, no inventa flechas y lo avisa', () => {
    const actual = arquitecturaRotacion();
    const antigua = { ...actual, connections: [] } as ArchitectureDecision;
    const { container } = render(<ArchitectureDiagram value={antigua} />);
    expect(screen.getByText(/no declara cómo se conectan/)).toBeInTheDocument();
    expect(container.querySelectorAll('path[marker-end]')).toHaveLength(0);
  });

  it('descarga el diagrama como .drawio', async () => {
    const usuario = userEvent.setup();
    const crear = vi.fn(() => 'blob:x');
    const revocar = vi.fn();
    Object.assign(URL, { createObjectURL: crear, revokeObjectURL: revocar });
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<ArchitectureDiagram value={arquitecturaRotacion()} />);
    await usuario.click(screen.getByRole('button', { name: /Exportar .drawio/ }));
    expect(crear).toHaveBeenCalledOnce();
    const blob = (crear.mock.calls[0] as unknown as [Blob])[0];
    expect(await blob.text()).toContain('<mxfile');
    expect(clic).toHaveBeenCalledOnce();
    clic.mockRestore();
  });
});
