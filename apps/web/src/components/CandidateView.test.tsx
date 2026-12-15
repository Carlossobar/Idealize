import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { DiscoveryOutput } from '@idealize/schemas';
import { CandidateView } from './CandidateView';

const caso = {
  id: 'ut-001',
  title: 'Turnos contiguos no se solapan',
  description: 'Dos turnos que se tocan en un extremo no se solapan.',
  requirementIds: ['asignar-turno'],
  businessRuleIds: ['sin-turnos-solapados'],
  target: 'La validación de solapamiento al asignar un turno',
  preconditions: ['ana tiene un turno de 09:00 a 11:00.'],
  inputs: ['turno de 11:00 a 13:00', 'turno de 10:59 a 13:00'],
  expectedResult: 'El de 11:00 se acepta; el de 10:59 se marca como solapado.',
  boundaryCases: ['Un minuto de solape sí cuenta'],
  dependencies: [],
  mocks: ['reloj del sistema'],
  suggestedFramework: 'Vitest',
  refs: [],
};

const discovery = {
  requirements: [{ id: 'asignar-turno', statement: 'El líder asigna turnos' }],
  businessRules: [
    { id: 'sin-turnos-solapados', statement: 'Sin turnos solapados' },
    { id: 'solo-lider-asigna', statement: 'Solo el líder asigna' },
  ],
} as unknown as DiscoveryOutput;

describe('propuesta de la etapa 8, tests unitarios', () => {
  it('muestra cada caso con todo lo que recibirá la IA que implemente', () => {
    render(<CandidateView stage="unit-tests" candidate={{ cases: [caso] }} />);
    expect(screen.getByText('1 caso de prueba unitaria')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: caso.title })).toBeInTheDocument();
    expect(screen.getByText(caso.target)).toBeInTheDocument();
    expect(screen.getByText(caso.expectedResult)).toBeInTheDocument();
    expect(screen.getByText('turno de 10:59 a 13:00')).toBeInTheDocument();
    expect(screen.getByText('Regla · sin-turnos-solapados')).toBeInTheDocument();
    expect(screen.getByText('reloj del sistema')).toBeInTheDocument();
  });

  it('avisa qué reglas de negocio aprobadas quedaron sin caso', () => {
    render(<CandidateView stage="unit-tests" candidate={{ cases: [caso] }} context={{ discovery }} />);
    expect(screen.getByText(/Reglas de negocio sin ningún caso: solo-lider-asigna/)).toBeInTheDocument();
  });

  it('si la propuesta no valida, muestra el JSON tal cual', () => {
    render(<CandidateView stage="unit-tests" candidate={{ cases: [] }} />);
    expect(screen.getByText(/"cases": \[\]/)).toBeInTheDocument();
  });
});
