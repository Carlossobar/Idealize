import { describe, expect, it } from 'vitest';
import {
  ProjectState,
  SCHEMA_VERSION,
  createInitialProjectState,
  unresolvedBlockers,
} from '../src/index.js';
import { NOW, PROJECT_ID, RUN_ID, USER_ID, validDiscovery } from './fixtures.js';

function baseState() {
  return createInitialProjectState({
    projectId: PROJECT_ID,
    runId: RUN_ID,
    title: 'Rotación de soporte',
    rawIdea: 'Quiero algo para organizar los turnos de soporte del equipo.',
    createdBy: USER_ID,
    now: NOW,
  });
}

describe('createInitialProjectState', () => {
  it('produce un estado que valida contra ProjectState', () => {
    const state = baseState();
    expect(() => ProjectState.parse(state)).not.toThrow();
    expect(state.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it('arranca en la primera etapa con todas las secciones vacías', () => {
    const state = baseState();
    expect(state.meta.currentStage).toBe('problem-definition');
    expect(state.discovery).toBeNull();
    expect(state.documents).toBeNull();
  });

  it('inicializa las nueve etapas en pending', () => {
    const state = baseState();
    const stages = Object.values(state.stages);
    expect(stages).toHaveLength(9);
    expect(stages.every((s) => s.status === 'pending' && s.attempts === 0)).toBe(true);
  });

  it('el creador queda como miembro para que el proyecto sea privado por defecto', () => {
    expect(baseState().meta.memberIds).toEqual([USER_ID]);
  });
});

describe('ProjectState — casos inválidos', () => {
  it('rechaza una versión de esquema distinta', () => {
    const state = { ...baseState(), schemaVersion: '0.9.0' };
    expect(ProjectState.safeParse(state).success).toBe(false);
  });

  it('rechaza un projectId que no es UUID', () => {
    const state = baseState();
    state.meta.projectId = 'proyecto-1' as never;
    expect(ProjectState.safeParse(state).success).toBe(false);
  });

  it('rechaza un estado al que le falta una etapa', () => {
    const state = baseState();
    delete (state.stages as Record<string, unknown>)['architecture'];
    expect(ProjectState.safeParse(state).success).toBe(false);
  });

  it('rechaza una etapa con un status desconocido', () => {
    const state = baseState();
    (state.stages as Record<string, { status: string }>)['data-model']!.status = 'casi-lista';
    expect(ProjectState.safeParse(state).success).toBe(false);
  });

  it('rechaza una sección sin procedencia: la trazabilidad no es opcional', () => {
    const state = baseState();
    (state as Record<string, unknown>)['discovery'] = { value: validDiscovery };
    expect(ProjectState.safeParse(state).success).toBe(false);
  });

  it('acepta una sección completa con su procedencia', () => {
    const state = baseState();
    (state as Record<string, unknown>)['discovery'] = {
      value: validDiscovery,
      provenance: {
        producedBy: 'A1_DISCOVERY',
        runId: RUN_ID,
        at: NOW,
        editedByHuman: false,
        editedBy: null,
      },
    };
    expect(ProjectState.safeParse(state).success).toBe(true);
  });
});

describe('unresolvedBlockers', () => {
  const question = {
    id: 'zona-horaria',
    stage: 'mvp-scope' as const,
    question: '¿Los agentes están en una sola zona horaria?',
    rationale: 'Cambia el modelo de datos de los turnos',
    suggestedAnswers: [],
    fallbackAssumption: null,
    answeredBy: null,
    answeredAt: null,
  };

  it('devuelve las bloqueantes sin responder', () => {
    const state = baseState();
    state.openQuestions = [{ ...question, severity: 'blocking', answer: null }];
    expect(unresolvedBlockers(state)).toHaveLength(1);
  });

  it('ignora las bloqueantes ya respondidas', () => {
    const state = baseState();
    state.openQuestions = [{ ...question, severity: 'blocking', answer: 'Sí, todos en Chile' }];
    expect(unresolvedBlockers(state)).toHaveLength(0);
  });

  it('ignora las diferibles aunque no tengan respuesta', () => {
    const state = baseState();
    state.openQuestions = [{ ...question, severity: 'deferrable', answer: null }];
    expect(unresolvedBlockers(state)).toHaveLength(0);
  });
});
