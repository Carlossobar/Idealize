/**
 * Catálogo de mutantes: cambios pequeños y deliberados sobre el código de
 * producción que **deben** hacer fallar la suite.
 *
 * Es la respuesta a la única pregunta que importa de un test generado por un
 * modelo: ¿comprueba algo, o solo ejecuta código y afirma lo que ya pasó? Un
 * test que sigue verde con la regla de autorización desactivada no está
 * probando la autorización, por muchos `expect` que tenga.
 *
 * Cada mutante apunta a una invariante de negocio, no a una línea cualquiera.
 */
export interface Mutant {
  /** Id estable en kebab-case. T1 promete matarlos por este id. */
  id: string;
  /** Ruta del archivo, relativa a la raíz del monorepo. */
  file: string;
  /** Texto exacto a reemplazar. Debe aparecer una sola vez en el archivo. */
  find: string;
  replace: string;
  /** Qué invariante rompe. Va en el prompt de T1. */
  description: string;
  /** Qué debería atrapar el mutante, en términos de comportamiento observable. */
  hint: string;
}

export const MUTANTS: readonly Mutant[] = [
  {
    id: 'v1-endpoint-sin-entidad-degradado',
    file: 'packages/agents/src/validators/rules.ts',
    find: `    code: 'ENDPOINT_SIN_ENTIDAD',
    severity: 'error',`,
    replace: `    code: 'ENDPOINT_SIN_ENTIDAD',
    severity: 'warning',`,
    description:
      'Un endpoint que toca una entidad inexistente pasa a ser solo un aviso y deja de detener la etapa.',
    hint: 'Un test que compruebe la severidad del hallazgo, no solo que el hallazgo exista.',
  },
  {
    id: 'v1-endpoint-sin-entidad-ciega',
    file: 'packages/agents/src/validators/rules.ts',
    find: 'const colgantes = faltantes(endpoint.touchesEntityIds, entidades);',
    replace: 'const colgantes: string[] = [];',
    description: 'La regla deja de mirar las entidades que los endpoints citan.',
    hint: 'Un test que rompa la referencia de un endpoint a una entidad y espere el hallazgo.',
  },
  {
    id: 'v1-autorizacion-desactivada',
    file: 'packages/agents/src/validators/rules.ts',
    find: '          (endpoint) => endpoint.allowedRoles.length > 0 && endpoint.authorizationRule === null,',
    replace: '          () => false,',
    description:
      'Un endpoint que restringe roles sin declarar regla de autorización deja de reportarse.',
    hint: 'Un test que ponga `authorizationRule` en null sobre un endpoint con roles.',
  },
  {
    id: 'v1-rol-negado-invisible',
    file: 'packages/agents/src/validators/rules.ts',
    find: `            (endpoint) =>
                endpoint.allowedRoles.length > 0 && !endpoint.allowedRoles.includes(role),`,
    replace: `            () => false,`,
    description:
      'La interfaz puede mostrarle a un rol pantallas cuyos endpoints el backend le va a negar.',
    hint: 'Un test con una pantalla visible para un rol que sus endpoints no autorizan.',
  },
  {
    id: 'grafo-reintentos-sin-tope',
    file: 'packages/graph/src/nodes.ts',
    find: 'export const MAX_VALIDATION_ATTEMPTS = 2;',
    replace: 'export const MAX_VALIDATION_ATTEMPTS = 99;',
    description:
      'El ciclo especialista→validador deja de cortar en dos intentos y puede quemar el presupuesto.',
    hint: 'Un test que falle la validación repetidamente y compruebe cuándo se escala al humano.',
  },
  {
    id: 'gate-aprueba-con-bloqueantes',
    file: 'packages/graph/src/nodes.ts',
    find: '    if (blockers.length > 0) {\n      const request: GateRequest = { type: \'answer-blockers\', stage, questions: blockers };',
    replace: '    if (false) {\n      const request: GateRequest = { type: \'answer-blockers\', stage, questions: blockers };',
    description:
      'El gate deja de pedir respuestas y permite aprobar una etapa con preguntas bloqueantes abiertas.',
    hint: 'Un test que ponga una pregunta bloqueante sin responder y espere el gate de respuestas.',
  },
  {
    id: 'schema-requisitos-opcionales',
    file: 'packages/schemas/src/discovery.ts',
    find: '  requirements: z.array(Requirement).min(1),',
    replace: '  requirements: z.array(Requirement).min(0),',
    description: 'Un Discovery sin ningún requisito pasa a validar.',
    hint: 'Un test que valide un Discovery con `requirements: []` y espere que falle.',
  },
  {
    id: 'presupuesto-sin-tope',
    file: 'packages/llm/src/ledger.ts',
    find: '    if (this.exceeded) {',
    replace: '    if (false) {',
    description: 'El tope duro de tokens deja de detener una corrida desbocada.',
    hint: 'Un test que agote el presupuesto y espere `TokenBudgetExceededError`.',
  },
];

/** Mutantes que tocan un archivo dado. */
export function mutantsForFile(file: string): Mutant[] {
  return MUTANTS.filter((mutant) => mutant.file === file);
}

export function mutantById(id: string): Mutant | undefined {
  return MUTANTS.find((mutant) => mutant.id === id);
}
