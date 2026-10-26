import { describe, expect, it } from 'vitest';
import { groupByResource, matchJourney, resourceOf, stems } from './api-journey';
import { apiRotacion, dataModelRotacion, discoveryRotacion } from './fixtures.test-helper';

describe('matchJourney', () => {
  it('enlaza cada paso del recorrido de rotación con el endpoint que lo hace posible', () => {
    const journey = discoveryRotacion().mvpScope.primaryJourney;
    const estaciones = matchJourney(journey, apiRotacion(), dataModelRotacion());
    expect(estaciones.map((s) => s.endpoint?.id ?? null)).toEqual([
      'crear-rotacion',
      'asignar-turno',
      'publicar-rotacion',
      'listar-turnos',
    ]);
  });

  it('deja la estación sin endpoint si no comparte ninguna palabra', () => {
    const [estacion] = matchJourney(
      [{ order: 1, actorPersonaId: 'x', action: 'Llama por teléfono', systemResponse: 'Nada cambia' }],
      apiRotacion(),
    );
    expect(estacion!.endpoint).toBeNull();
  });

  it('compara por raíces, sin tildes ni palabras de relleno', () => {
    expect(stems('Rotación de las rotaciones para cada mes')).toEqual(new Set(['rotac']));
  });
});

describe('agrupación por recurso', () => {
  it('usa el primer segmento fijo de la ruta', () => {
    expect(resourceOf('/rotaciones/{id}/turnos')).toBe('rotaciones');
    expect(resourceOf('/{id}')).toBe('raíz');
    const grupos = groupByResource(apiRotacion());
    expect(grupos.map((g) => [g.resource, g.endpoints.length])).toEqual([['rotaciones', 5]]);
  });
});
