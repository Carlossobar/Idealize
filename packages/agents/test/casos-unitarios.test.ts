import { describe, expect, it } from 'vitest';
import { UnitTestCase, type DiscoveryOutput } from '@idealize/schemas';
import { unitTraceabilityIssues } from '../src/specialists/a6-templates.js';
import { GOLDEN } from './helpers.js';

/**
 * Evaluación de especificaciones de pruebas unitarias sobre varios tipos de
 * app usando SOLO los requisitos y reglas reales del golden set. Ningún id
 * inventado: cada `requirementIds`/`businessRuleIds` se verifica contra la
 * salida de A1 de esa misma app.
 */

const casoUnitario = (
  parcial: Partial<UnitTestCase> & Pick<UnitTestCase, 'id' | 'title' | 'description'>,
): UnitTestCase => ({
  requirementIds: [],
  businessRuleIds: [],
  target: parcial.title,
  preconditions: ['El sistema está disponible.'],
  inputs: ['entrada de prueba'],
  expectedResult: 'El comportamiento descrito se cumple.',
  boundaryCases: ['La variante negativa debe fallar.'],
  dependencies: [],
  mocks: [],
  suggestedFramework: 'Vitest',
  refs: [],
  ...parcial,
});

const discoveryDe = (app: string): DiscoveryOutput => a1DiscoveryOutput(app);

const a1DiscoveryOutput = (app: string): DiscoveryOutput => {
  const caso = GOLDEN.a1.find((c) => c.input.id === app);
  if (caso === undefined) throw new Error(`sin golden A1 para ${app}`);
  return caso.output as DiscoveryOutput;
};

/** Comprueba que el caso solo cita ids que existen en su app. */
function trazabilidadValida(app: string, casos: UnitTestCase[]): void {
  const discovery = discoveryDe(app);
  const requisitos = new Set(discovery.requirements.map((r) => r.id));
  const reglas = new Set(discovery.businessRules.map((r) => r.id));
  for (const caso of casos) {
    for (const citado of caso.requirementIds) {
      expect(requisitos.has(citado), `${caso.id} cita requisito inexistente ${citado}`).toBe(true);
    }
    for (const citado of caso.businessRuleIds) {
      expect(reglas.has(citado), `${caso.id} cita regla inexistente ${citado}`).toBe(true);
    }
    expect(
      caso.requirementIds.length + caso.businessRuleIds.length,
      `${caso.id} sin trazabilidad`,
    ).toBeGreaterThan(0);
    expect(unitTraceabilityIssues([caso], discovery)).toEqual([]);
    expect(UnitTestCase.parse(caso)).toBeTruthy();
  }
}

describe('aplicación de calendario — reservas de salas (caso obligatorio)', () => {
  const casos = [
    casoUnitario({
      id: 'ut-res-001',
      title: 'Una reserva no puede durar más de dos horas',
      description:
        'Al reservar una sala, una duración mayor a dos horas se rechaza y el sistema no guarda la reserva.',
      requirementIds: ['reservar-sala'],
      businessRuleIds: ['duracion-maxima-dos-horas'],
      target: 'La validación de duración al reservar una sala',
      preconditions: ['El estudiante está autenticado.', 'La sala tiene disponibilidad.'],
      inputs: ['reserva de 30 minutos', 'reserva de dos horas y media'],
      expectedResult:
        'La reserva de 30 minutos se acepta; la de dos horas y media se rechaza sin guardar.',
      boundaryCases: [
        'Duración exacta de dos horas: aceptada',
        'Duración de dos horas y un minuto: rechazada',
        'Duración fuera del horario de atención: rechazada',
      ],
      dependencies: ['Disponibilidad de la sala'],
      mocks: ['reloj del sistema'],
      refs: ['reservar-sala'],
    }),
    casoUnitario({
      id: 'ut-res-002',
      title: 'Una sala no admite dos reservas solapadas',
      description:
        'Al reservar una sala en un rango ocupado por otra reserva activa, el sistema rechaza la nueva reserva.',
      requirementIds: ['reservar-sala'],
      businessRuleIds: ['sin-solapamiento-en-sala'],
      target: 'La validación de solapamiento al reservar una sala',
      preconditions: ['La sala tiene una reserva activa de 10:00 a 11:00.'],
      inputs: [
        'reserva de 10:30 a 11:30 en la misma sala',
        'reserva de 11:00 a 12:00 en la misma sala',
      ],
      expectedResult: 'La reserva de 10:30 se rechaza por solape; la de 11:00 se acepta.',
      boundaryCases: [
        'Una reserva que empieza justo al terminar otra: aceptada',
        'Una reserva solapada con un bloqueo vigente: rechazada',
      ],
      dependencies: ['Reservas y bloqueos existentes'],
      mocks: [],
      refs: ['reservar-sala'],
    }),
  ];

  it('genera casos estructurados trazados a ids reales de la app', () => {
    trazabilidadValida('reservas-salas-estudio', casos);
    expect(casos).toHaveLength(2);
  });

  it('no inventa requisitos: todo id citado existe en la salida aprobada', () => {
    const discovery = discoveryDe('reservas-salas-estudio');
    const requisitos = discovery.requirements.map((r) => r.id);
    expect(requisitos).toContain('reservar-sala');
    expect(discovery.businessRules.map((r) => r.id)).toEqual(
      expect.arrayContaining(['duracion-maxima-dos-horas', 'sin-solapamiento-en-sala']),
    );
  });
});

describe('aplicación de calendario — rotación de turnos', () => {
  const casos = [
    casoUnitario({
      id: 'ut-cal-001',
      title: 'Turnos contiguos del mismo agente no se solapan',
      description:
        'Al asignar un turno al mismo agente, dos turnos que se tocan en un extremo no generan conflicto; si comparten un minuto, sí.',
      requirementIds: ['asignar-turno'],
      businessRuleIds: ['sin-turnos-solapados'],
      target: 'La validación de solapamiento al asignar un turno',
      preconditions: ['El agente ana ya tiene un turno de 09:00 a 11:00.'],
      inputs: ['turno de ana de 11:00 a 13:00', 'turno de ana de 10:59 a 13:00'],
      expectedResult:
        'El turno de 11:00 se acepta sin conflictos; el de 10:59 se marca como solapado.',
      boundaryCases: [
        'Turno que empieza al terminar otro: sin conflicto',
        'Un minuto de solape: con conflicto',
      ],
      dependencies: [],
      mocks: [],
      refs: ['asignar-turno'],
    }),
    casoUnitario({
      id: 'ut-cal-002',
      title: 'Una rotación con turnos descubiertos no se puede publicar',
      description:
        'La publicación de una rotación falla si existe un turno sin agente asignado; con todos asignados, la publicación procede.',
      requirementIds: ['bloquear-publicacion-inconsistente'],
      businessRuleIds: ['publicacion-sin-huecos'],
      target: 'La validación previa a publicar una rotación',
      preconditions: ['La rotación existe en borrador con al menos un turno sin agente.'],
      inputs: ['publicar la rotación con un turno sin cubrir', 'publicar la rotación completa'],
      expectedResult:
        'La rotación incompleta responde 409 con los turnos sin cubrir; la completa se publica.',
      boundaryCases: [
        'Rotación sin ningún turno: se trata como mes sin turnos, no como publicación inválida',
        'Turno descubierto tras la verificación: la publicación sigue bloqueada',
      ],
      dependencies: [],
      mocks: [],
      refs: ['bloquear-publicacion-inconsistente'],
    }),
  ];

  it('genera casos estructurados trazados a ids reales de la app', () => {
    trazabilidadValida('rotacion-soporte', casos);
    expect(casos).toHaveLength(2);
  });
});

describe('pedidos de colaciones', () => {
  const casos = [
    casoUnitario({
      id: 'ut-col-001',
      title: 'No se aceptan pedidos después del corte',
      description: 'Un pedido enviado después de las once del día anterior al servicio se rechaza.',
      requirementIds: ['elegir-menu'],
      businessRuleIds: ['corte-a-las-once-del-dia-anterior'],
      target: 'La validación del corte horario al elegir menú',
      preconditions: ['El colaborador está autenticado.', 'El menú del día está publicado.'],
      inputs: ['pedido a las 10:59 del día anterior', 'pedido a las 11:00 del día anterior'],
      expectedResult: 'El pedido de las 10:59 se acepta; el de las 11:00 se rechaza por corte.',
      boundaryCases: [
        'Pedido exactamente a las 11:00: rechazado',
        'Pedido en domingo para feriado: se corte el viernes, no el domingo',
      ],
      dependencies: ['Reloj del sistema'],
      mocks: ['reloj del sistema'],
      refs: ['elegir-menu'],
    }),
    casoUnitario({
      id: 'ut-col-002',
      title: 'Un colaborador tiene como máximo un pedido por día',
      description:
        'Al elegir menú con un pedido activo para la misma fecha, el sistema rechaza el segundo pedido.',
      requirementIds: ['elegir-menu'],
      businessRuleIds: ['un-pedido-por-persona-y-dia'],
      target: 'La validación de pedido duplicado al elegir menú',
      preconditions: ['El colaborador ya tiene un pedido activo para mañana.'],
      inputs: ['segundo pedido para mañana', 'pedido para pasado mañana'],
      expectedResult: 'El segundo pedido para mañana se rechaza; el de pasado mañana se acepta.',
      boundaryCases: [
        'Pedido cancelado y vuelto a pedir el mismo día: aceptado',
        'Dos pedidos en la misma solicitud: el segundo se ignora',
      ],
      dependencies: ['Pedidos existentes del colaborador'],
      mocks: [],
      refs: ['elegir-menu'],
    }),
  ];

  it('genera casos estructurados trazados a ids reales de la app', () => {
    trazabilidadValida('pedidos-colaciones', casos);
    expect(casos).toHaveLength(2);
  });
});

describe('venta de repuestos de taller', () => {
  const casos = [
    casoUnitario({
      id: 'ut-tal-001',
      title: 'El stock no queda negativo al registrar un movimiento',
      description:
        'Un movimiento de salida mayor al stock disponible se rechaza y no altera el stock.',
      requirementIds: ['registrar-movimiento'],
      businessRuleIds: ['stock-no-negativo'],
      target: 'La validación de stock al registrar un movimiento',
      preconditions: ['El repuesto tiene stock disponible de 3 unidades.'],
      inputs: ['salida de 2 unidades', 'salida de 4 unidades'],
      expectedResult:
        'La salida de 2 se registra y deja stock 1; la de 4 se rechaza sin registrar.',
      boundaryCases: [
        'Salida que deja stock en cero: aceptada',
        'Salida de una unidad más que el stock: rechazada',
      ],
      dependencies: ['Stock actual del repuesto'],
      mocks: [],
      refs: ['registrar-movimiento'],
    }),
    casoUnitario({
      id: 'ut-tal-002',
      title: 'Los movimientos registrados son inmutables',
      description: 'Un intento de modificar o eliminar un movimiento registrado se rechaza.',
      requirementIds: ['registrar-movimiento'],
      businessRuleIds: ['movimientos-inmutables'],
      target: 'La protección de movimientos registrados',
      preconditions: ['Existe un movimiento registrado de entrada.'],
      inputs: ['modificar el movimiento registrado', 'eliminar el movimiento registrado'],
      expectedResult: 'Ambas operaciones se rechazan y el movimiento queda sin cambios.',
      boundaryCases: [
        'Un movimiento con datos erróneos se corrige con otro movimiento, no editando',
        'Dos modificaciones simultáneas: ambas rechazadas',
      ],
      dependencies: [],
      mocks: [],
      refs: ['registrar-movimiento'],
    }),
  ];

  it('genera casos estructurados trazados a ids reales de la app', () => {
    trazabilidadValida('taller-repuestos', casos);
    expect(casos).toHaveLength(2);
  });
});

describe('voluntariado de ONG', () => {
  const casos = [
    casoUnitario({
      id: 'ut-vol-001',
      title: 'Un voluntario tiene como máximo una inscripción por actividad',
      description:
        'Al inscribirse en una actividad con inscripción activa, el sistema rechaza la segunda inscripción.',
      requirementIds: ['inscribirse-en-actividad'],
      businessRuleIds: ['una-inscripcion-por-actividad'],
      target: 'La validación de inscripción duplicada',
      preconditions: ['El voluntario tiene una inscripción activa en la actividad.'],
      inputs: ['segunda inscripción en la misma actividad'],
      expectedResult: 'La segunda inscripción se rechaza.',
      boundaryCases: [
        'Reinscripción tras cancelar: reactiva la misma inscripción',
        'Inscripción en otra actividad distinta: aceptada',
      ],
      dependencies: ['Inscripciones existentes del voluntario'],
      mocks: [],
      refs: ['inscribirse-en-actividad'],
    }),
    casoUnitario({
      id: 'ut-vol-002',
      title: 'Un voluntario no puede estar en dos actividades solapadas',
      description:
        'Al inscribirse en una actividad cuyo horario se solapa con otra confirmada, el sistema rechaza la inscripción.',
      requirementIds: ['inscribirse-en-actividad'],
      businessRuleIds: ['sin-inscripciones-solapadas'],
      target: 'La validación de horarios al inscribirse',
      preconditions: ['El voluntario está confirmado en una actividad de 10:00 a 12:00.'],
      inputs: [
        'inscripción en actividad de 11:00 a 13:00',
        'inscripción en actividad de 12:00 a 14:00',
      ],
      expectedResult: 'La de 11:00 se rechaza por solape; la de 12:00 se acepta.',
      boundaryCases: [
        'Actividad que empieza al terminar otra: aceptada',
        'Actividad solapada solo con una inscripción en lista de espera: aceptada',
      ],
      dependencies: ['Actividades confirmadas del voluntario'],
      mocks: [],
      refs: ['inscribirse-en-actividad'],
    }),
  ];

  it('genera casos estructurados trazados a ids reales de la app', () => {
    trazabilidadValida('voluntariado-ong', casos);
    expect(casos).toHaveLength(2);
  });
});

describe('pertinencia de la trazabilidad (requisito O regla)', () => {
  const discovery = discoveryDe('rotacion-soporte');

  it('señala una regla de negocio citada como requisito', () => {
    const caso = casoUnitario({
      id: 'ut-err-001',
      title: 'Caso que cita una regla en el campo de requisitos',
      description: 'La trazabilidad apunta al tipo equivocado de id.',
      requirementIds: ['sin-turnos-solapados'],
    });
    const problemas = unitTraceabilityIssues([caso], discovery);
    expect(problemas.join(' ')).toContain('no es un requisito aprobado');
  });

  it('señala un requisito citado como regla de negocio', () => {
    const caso = casoUnitario({
      id: 'ut-err-002',
      title: 'Caso que cita un requisito en el campo de reglas',
      description: 'La trazabilidad apunta al tipo equivocado de id.',
      businessRuleIds: ['asignar-turno'],
    });
    const problemas = unitTraceabilityIssues([caso], discovery);
    expect(problemas.join(' ')).toContain('no es una regla de negocio aprobada');
  });

  it('señala ids inexistentes en cualquiera de los dos campos', () => {
    const caso = casoUnitario({
      id: 'ut-err-003',
      title: 'Caso con ids inventados',
      description: 'La trazabilidad cita ids que no existen.',
      requirementIds: ['requisito-inventado'],
      businessRuleIds: ['regla-inventada'],
    });
    const problemas = unitTraceabilityIssues([caso], discovery);
    expect(problemas).toHaveLength(2);
  });

  it('un caso sin requisitos ni reglas no supera el schema', () => {
    const resultado = UnitTestCase.safeParse(
      casoUnitario({
        id: 'ut-err-004',
        title: 'Caso sin trazabilidad',
        description: 'Ningún requisito ni regla citado.',
      }),
    );
    expect(resultado.success).toBe(false);
  });
});
