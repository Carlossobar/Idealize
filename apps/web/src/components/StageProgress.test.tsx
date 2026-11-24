import { describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import { StageProgress, stageStates } from './StageProgress';

describe('avance de las etapas (ID-78)', () => {
  it('sin nada aprobado, todo pendiente', () => {
    const estados = stageStates([], null);
    expect(Object.values(estados).every((e) => e === 'pendiente')).toBe(true);
  });

  it('el Discovery aprobado completa las tres primeras etapas', () => {
    const estados = stageStates(['discovery'], 'data-model');
    expect(estados['problem-definition']).toBe('aprobada');
    expect(estados['mvp-scope']).toBe('aprobada');
    expect(estados['data-model']).toBe('actual');
    expect(estados['api-design']).toBe('pendiente');
  });

  it('las etapas antes del gate actual cuentan como pasadas aunque su sección no esté completa', () => {
    // A1 cubre tres etapas: en el gate de usuarios, el problema ya se aprobó
    // aunque el Discovery todavía no sea artefacto.
    expect(stageStates([], 'target-users')['problem-definition']).toBe('aprobada');
  });

  it('marca la etapa actual para los lectores de pantalla', () => {
    render(<StageProgress states={stageStates(['discovery'], 'data-model')} />);
    expect(screen.getByText('3 de 9 etapas aprobadas')).toBeInTheDocument();
    expect(screen.getByText('Datos').closest('li')).toHaveAttribute('aria-current', 'step');
  });

  it('solo se pueden abrir las etapas aprobadas y la actual', async () => {
    const onSelect = vi.fn();
    render(<StageProgress states={stageStates(['discovery'], 'data-model')} selected="data-model" onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: /Problema/ }));
    expect(onSelect).toHaveBeenCalledWith('problem-definition');
    expect(screen.queryByRole('button', { name: /API/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Datos/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
