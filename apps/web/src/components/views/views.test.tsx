import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ArchitectureDecision } from '@idealize/schemas';
import { ApiExplorer, ArchitectureDiagram, DataModelDiagram, ScreensGallery } from './index';
import { onAskCopilot, showComponent, showEndpoint } from './api-events';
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
    expect(zoom).toHaveTextContent('120%');
    // El paso es proporcional: alejar vuelve exactamente al punto de partida.
    await usuario.click(screen.getByRole('button', { name: 'Alejar' }));
    expect(zoom).toHaveTextContent('100%');
  });
});

describe('zoom del modelo de datos', () => {
  const rueda = (el: Element, deltaY: number) =>
    el.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, bubbles: true, cancelable: true }));

  it('el pinch acerca de a poco, no a saltos', () => {
    render(<DataModelDiagram value={dataModelColaciones()} />);
    const visor = screen.getByRole('application');
    const zoom = screen.getByRole('group', { name: 'Zoom' });
    // Un pinch manda muchos eventos chicos: cada uno mueve apenas el zoom.
    act(() => rueda(visor, -4));
    expect(zoom).toHaveTextContent('101%');
    act(() => {
      for (let i = 0; i < 20; i++) rueda(visor, -4);
    });
    expect(zoom).toHaveTextContent('134%');
  });

  it('una muesca rápida de la rueda equivale a un paso de botón, no más', () => {
    render(<DataModelDiagram value={dataModelColaciones()} />);
    act(() => rueda(screen.getByRole('application'), -400));
    expect(screen.getByRole('group', { name: 'Zoom' })).toHaveTextContent('119%');
  });

  it('la rueda sin Ctrl no hace zoom: sigue desplazando la página', () => {
    render(<DataModelDiagram value={dataModelColaciones()} />);
    const evento = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    act(() => {
      screen.getByRole('application').dispatchEvent(evento);
    });
    expect(evento.defaultPrevented).toBe(false);
    expect(screen.getByRole('group', { name: 'Zoom' })).toHaveTextContent('100%');
  });
});

describe('ApiExplorer', () => {
  const recorrido = () => {
    const discovery = discoveryRotacion();
    return render(
      <ApiExplorer
        value={apiRotacion()}
        journey={discovery.mvpScope.primaryJourney}
        personas={discovery.targetUsers.personas}
        dataModel={dataModelRotacion()}
      />,
    );
  };

  it('cuenta la API como el recorrido, con el primer endpoint abierto en su lugar', () => {
    recorrido();
    const ruta = screen.getByRole('region', { name: 'El recorrido, paso a paso' });
    expect(ruta.querySelectorAll('.v-api2-paso')).toHaveLength(4);
    expect(ruta).toHaveTextContent('Líder de soporte: Crea una rotación');
    expect(screen.getByText('4 de 4')).toBeInTheDocument();

    const ficha = screen.getByRole('region', { name: 'Ficha de POST /rotaciones' });
    expect(ficha).toHaveTextContent('Qué hace');
    expect(within(ficha).getByText('409')).toBeInTheDocument();
    expect(ficha).toHaveTextContent('Choca con el estado actual.');
    // Lo que queda fuera del recorrido, por recurso.
    expect(screen.getByRole('region', { name: 'Otros endpoints' })).toHaveTextContent('/rotaciones');
  });

  it('despliega otro endpoint y simula su llamada', () => {
    vi.useFakeTimers();
    try {
      recorrido();
      fireEvent.click(screen.getByRole('button', { name: /PUT \/rotaciones\/\{rotacionId\}\/turnos\/\{turnoId\}/ }));
      const ficha = screen.getByRole('region', { name: 'Ficha de PUT /rotaciones/{rotacionId}/turnos/{turnoId}' });
      expect(within(ficha).getByText(/agenteId/)).toBeInTheDocument();

      fireEvent.click(within(ficha).getByRole('button', { name: /Simular llamada/ }));
      expect(ficha).toHaveTextContent('Simulando la llamada');
      act(() => {
        vi.advanceTimersByTime(700);
      });
      expect(ficha).toHaveTextContent('simulado');
      expect(within(ficha).getByRole('button', { name: 'Ocultar la respuesta en JSON' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('abre la ficha pedida desde la columna y deja la pregunta empezada para el Copiloto', () => {
    recorrido();
    act(() => showEndpoint('publicar-rotacion'));
    const ficha = screen.getByRole('region', { name: 'Ficha de POST /rotaciones/{rotacionId}/publicacion' });

    const preguntas: string[] = [];
    const dejar = onAskCopilot((t) => preguntas.push(t));
    fireEvent.click(within(ficha).getByRole('button', { name: 'Preguntar al Copiloto sobre este endpoint' }));
    dejar();
    expect(preguntas).toEqual(['Sobre POST /api/rotaciones/{rotacionId}/publicacion: ']);
  });

  it('funciona sin recorrido: agrupa por recurso y abre el primer endpoint', () => {
    render(<ApiExplorer value={apiRotacion()} />);
    expect(screen.queryByRole('region', { name: 'El recorrido, paso a paso' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Recurso rotaciones' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Ficha de GET /rotaciones' })).toBeInTheDocument();
  });
});

describe('ScreensGallery', () => {
  it('pone primero el prototipo, grande y en un solo dispositivo', async () => {
    const usuario = userEvent.setup();
    render(<ScreensGallery value={uxRotacion()} apiSpec={apiRotacion()} dataModel={dataModelRotacion()} />);

    const identidad = screen.getByRole('region', { name: 'Identidad de Turnera' });
    expect(identidad).toHaveTextContent('pizarra de turnos');
    expect(identidad).toHaveTextContent('barra lateral');

    const escena = screen.getByRole('group', { name: 'Calendario de turnos en escritorio' });
    // El contenido de A4, no el rótulo del bloque.
    expect(within(escena).getAllByText('Camila Rojas').length).toBeGreaterThan(0);

    const pantallas = screen.getByRole('navigation', { name: 'Pantallas' });
    expect(within(pantallas).getAllByRole('button')).toHaveLength(3);
    await usuario.click(within(pantallas).getByRole('button', { name: /Nueva rotación/ }));
    expect(screen.getByRole('group', { name: 'Nueva rotación en escritorio' })).toBeInTheDocument();

    await usuario.click(screen.getByRole('tab', { name: 'Celular' }));
    expect(screen.getByRole('group', { name: 'Nueva rotación en celular' })).toBeInTheDocument();
    await usuario.click(screen.getByRole('button', { name: 'Pantalla siguiente' }));
    expect(screen.getByRole('group', { name: 'Editor de rotación en celular' })).toBeInTheDocument();
  });

  it('el prototipo se recorre con clics, siguiendo la navegación y el menú de la app', async () => {
    const usuario = userEvent.setup();
    render(<ScreensGallery value={uxRotacion()} />);
    await usuario.click(screen.getAllByTitle('Lleva a «Nueva rotación»')[0]!);
    expect(screen.getByRole('group', { name: 'Nueva rotación en escritorio' })).toBeInTheDocument();
    await usuario.click(screen.getAllByTitle('Lleva a «Editor de rotación»')[0]!);
    const editor = screen.getByRole('group', { name: 'Editor de rotación en escritorio' });
    expect(within(editor).getByRole('group', { name: /cobertura/i })).toHaveTextContent('Turnos cubiertos');

    // El menú deja fuera las pantallas de destino, como el formulario.
    const menu = within(editor).getByRole('navigation', { name: 'Menú de Turnera' });
    expect(within(menu).queryByRole('button', { name: 'Nueva rotación' })).not.toBeInTheDocument();
    await usuario.click(within(menu).getByRole('button', { name: 'Calendario de turnos' }));
    expect(screen.getByRole('group', { name: 'Calendario de turnos en escritorio' })).toBeInTheDocument();
  });

  it('deja el sistema visual y la estructura plegados hasta que se piden', async () => {
    const usuario = userEvent.setup();
    render(<ScreensGallery value={uxRotacion()} />);
    expect(screen.queryByRole('region', { name: 'Sistema visual de Turnera' })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole('button', { name: /Sistema visual y por qué/ }));
    const sistema = screen.getByRole('region', { name: 'Sistema visual de Turnera' });
    expect(sistema).toHaveTextContent('Archivo');
    expect(sistema).toHaveTextContent('#3d348b');
    expect(sistema).not.toHaveTextContent('Tomado de tus fuentes');

    await usuario.click(screen.getByRole('button', { name: 'Ver estructura (wireframe)' }));
    expect(screen.queryAllByTitle(/^Lleva a/)).toHaveLength(0);
    await usuario.click(screen.getByRole('button', { name: 'Ver el diseño' }));
    expect(screen.getAllByTitle(/^Lleva a/).length).toBeGreaterThan(0);
  });

  it('un celular primero se muestra de entrada en celular', () => {
    const ux = uxRotacion();
    ux.visualSystem!.primaryDevice = 'celular';
    render(<ScreensGallery value={ux} />);
    const escena = screen.getByRole('group', { name: 'Calendario de turnos en celular' });
    expect(within(escena).getByRole('navigation', { name: 'Menú de Turnera' })).toBeInTheDocument();
  });

  it('cita las fuentes de las que tomó colores', async () => {
    const usuario = userEvent.setup();
    const ux = uxRotacion();
    ux.visualSystem!.palette.primary.fromSource = 2;
    ux.visualSystem!.inspiration = [{ source: 2, taken: ['Primario de la referencia'] }];
    const citar = vi.fn();
    render(<ScreensGallery value={ux} sourceNames={{ 2: 'Guía de marca' }} onCite={citar} />);
    await usuario.click(screen.getByRole('button', { name: /Sistema visual y por qué/ }));
    const sistema = screen.getByRole('region', { name: 'Sistema visual de Turnera' });
    expect(sistema).toHaveTextContent('Tomado de tus fuentes de inspiración');
    expect(sistema).toHaveTextContent('Guía de marca');
    fireEvent.click(within(sistema).getAllByRole('button', { name: 'Ver la fuente 2: Guía de marca' })[0]!);
    expect(citar).toHaveBeenCalledWith(2);
  });

  it('una propuesta anterior al sistema visual se ve como wireframe, en los tres formatos', async () => {
    const usuario = userEvent.setup();
    const ux = uxRotacion();
    ux.visualSystem = null;
    render(<ScreensGallery value={ux} apiSpec={apiRotacion()} dataModel={dataModelRotacion()} />);
    expect(screen.queryByRole('region', { name: /Identidad|Sistema visual/ })).not.toBeInTheDocument();
    expect(screen.queryAllByTitle(/^Lleva a/)).toHaveLength(0);

    const lista = screen.getByRole('complementary', { name: 'Lista de pantallas' });
    expect(within(lista).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('group', { name: /Calendario de turnos en escritorio, tablet y móvil/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Calendario de turnos/ })).toHaveTextContent('/turnos');
    await usuario.click(within(lista).getByRole('button', { name: /Nueva rotación/ }));
    await usuario.click(screen.getByRole('tab', { name: 'Móvil' }));
    expect(screen.getByRole('group', { name: 'Nueva rotación en movil' })).toBeInTheDocument();
  });

  it('abre y cierra el mapa de navegación', async () => {
    const usuario = userEvent.setup();
    render(<ScreensGallery value={uxRotacion()} />);
    await usuario.click(screen.getByRole('button', { name: /Mapa de navegación/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Mapa de navegación' });
    expect(within(dialogo).getAllByRole('button', { name: /^Ir a / })).toHaveLength(3);
    await usuario.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('ArchitectureDiagram', () => {
  const conContexto = () => {
    const d = discoveryRotacion();
    return {
      journey: d.mvpScope.primaryJourney,
      personas: d.targetUsers.personas,
      apiSpec: apiRotacion(),
      dataModel: dataModelRotacion(),
    };
  };

  it('dibuja las columnas en palabras simples, con nombres completos y flujos numerados', () => {
    render(<ArchitectureDiagram value={arquitecturaRotacion()} {...conContexto()} />);
    const diagrama = screen.getByRole('group', { name: /Diagrama de la arquitectura Cliente-Servidor Desacoplado/ });
    expect(diagrama).toHaveTextContent('Quién lo usa');
    expect(diagrama).toHaveTextContent('Dónde se decide');
    expect(diagrama).toHaveTextContent('Dónde se guarda');
    // El nombre largo se parte en dos líneas, sin cortarse.
    expect(diagrama).toHaveTextContent('Líderes y agentes');
    expect(diagrama).toHaveTextContent('de soporte');
    expect(diagrama.querySelectorAll('path[marker-end]')).toHaveLength(3);

    const viaje = screen.getByRole('region', { name: 'Cómo viaja una acción' });
    expect(within(viaje).getAllByRole('listitem')).toHaveLength(3);
    // La llamada a la API lleva un endpoint real de la etapa 05.
    expect(viaje).toHaveTextContent(/(GET|POST|PATCH|PUT|DELETE) \/api/);
  });

  it('abre la ficha de cada componente y la pide desde la especificación', async () => {
    const usuario = userEvent.setup();
    const preguntas: string[] = [];
    const dejar = onAskCopilot((t) => preguntas.push(t));
    render(<ArchitectureDiagram value={arquitecturaRotacion()} {...conContexto()} />);
    // Abre de entrada la del código del producto.
    const api = screen.getByRole('region', { name: 'Ficha de API Backend REST' });
    expect(api).toHaveTextContent('comparte TypeScript');
    expect(api).toHaveTextContent('Un contenedor en un servidor gestionado');
    expect(api).toHaveTextContent(/\d+ endpoints/);

    await usuario.click(screen.getByRole('button', { name: /Base de Datos Relacional, PostgreSQL 15/ }));
    const db = screen.getByRole('region', { name: 'Ficha de Base de Datos Relacional' });
    expect(db).toHaveTextContent(/\d+ tablas/);
    await usuario.click(within(db).getByRole('button', { name: /Preguntar al Copiloto/ }));
    expect(preguntas).toEqual(['Sobre el componente Base de Datos Relacional (PostgreSQL 15): ']);

    act(() => showComponent('web-spa'));
    expect(screen.getByRole('region', { name: 'Ficha de Frontend Web SPA' })).toBeInTheDocument();
    dejar();
  });

  it('explica por qué esta y no otra, en palabras', () => {
    render(<ArchitectureDiagram value={arquitecturaRotacion()} />);
    const porque = screen.getByRole('region', { name: 'Por qué esta arquitectura' });
    expect(porque).toHaveTextContent('Una app web para el calendario de turnos');
    expect(porque).toHaveTextContent('Equipo que lo opera');
    expect(porque).not.toHaveTextContent('con DevOps');
    expect(porque).toHaveTextContent('se asume un equipo pequeño');
    const alternativas = within(porque).getByRole('list', { name: 'Alternativas' });
    expect(within(alternativas).getAllByRole('listitem')).toHaveLength(4);
    expect(within(alternativas).getAllByRole('meter')).toHaveLength(4);
    // El monolito empata con la elegida: se dice por qué igual se descarta.
    expect(alternativas).toHaveTextContent('Encaja igual o mejor en puntaje');
  });

  it('con un artefacto antiguo, sin conexiones ni textos simples, no inventa nada y lo avisa', () => {
    const actual = arquitecturaRotacion();
    const antigua = { ...actual, connections: [], summary: '', needs: [] } as ArchitectureDecision;
    const { container } = render(<ArchitectureDiagram value={antigua} />);
    expect(screen.getByText(/no declara cómo se conectan/)).toBeInTheDocument();
    expect(container.querySelectorAll('path[marker-end]')).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Cómo viaja una acción' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Por qué esta arquitectura' })).toHaveTextContent('topología');
  });

  it('descarga el diagrama como .drawio', async () => {
    const usuario = userEvent.setup();
    const crear = vi.fn(() => 'blob:x');
    const revocar = vi.fn();
    Object.assign(URL, { createObjectURL: crear, revokeObjectURL: revocar });
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<ArchitectureDiagram value={arquitecturaRotacion()} />);
    await usuario.click(screen.getByText('Exportar'));
    await usuario.click(screen.getByRole('button', { name: /Exportar .drawio/ }));
    expect(crear).toHaveBeenCalledOnce();
    const blob = (crear.mock.calls[0] as unknown as [Blob])[0];
    expect(await blob.text()).toContain('<mxfile');
    expect(clic).toHaveBeenCalledOnce();
    clic.mockRestore();
  });
});
