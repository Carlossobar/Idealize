import type {
  ConsistencyFinding,
  MemberWithUser,
  OpenQuestion,
  PlatformUser,
  ProjectArtifact,
  ProjectDocument,
  ProjectLink,
  ProjectRole,
  ProjectSource,
  SourceBrief,
  ProjectSummary,
  RunSummary,
  StageId,
} from '@idealize/schemas';

/**
 * Cliente de la API (ID-191). Los tipos salen de `@idealize/schemas`, el mismo
 * contrato que usa el backend: si una forma cambia allá, esto deja de compilar
 * en vez de fallar en el navegador.
 */
const BASE = import.meta.env.VITE_API_URL ?? '/api';
const TOKEN_KEY = 'idealize.token';

export const tokenStore = {
  get: (): string | null => window.localStorage.getItem(TOKEN_KEY),
  set: (token: string) => window.localStorage.setItem(TOKEN_KEY, token),
  clear: () => window.localStorage.removeItem(TOKEN_KEY),
};

/** Error de la API con su estado y el código estable que devuelve el backend. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Metodo = 'GET' | 'POST' | 'PATCH' | 'DELETE';

async function llamar<T>(
  metodo: Metodo,
  ruta: string,
  cuerpo?: unknown,
  opciones: { token?: string | null; archivo?: File } = {},
): Promise<T> {
  const token = opciones.token === undefined ? tokenStore.get() : opciones.token;
  const headers: Record<string, string> = {};
  if (token) headers['authorization'] = `Bearer ${token}`;

  // Un archivo viaja crudo, con su nombre en una cabecera; todo lo demás, en JSON.
  let body: BodyInit | undefined;
  if (opciones.archivo) {
    headers['content-type'] = 'application/octet-stream';
    headers['x-file-name'] = encodeURIComponent(opciones.archivo.name);
    body = opciones.archivo;
  } else if (cuerpo !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(cuerpo);
  }

  let respuesta: Response;
  try {
    respuesta = await fetch(`${BASE}${ruta}`, {
      method: metodo,
      headers,
      ...(body !== undefined ? { body } : {}),
    });
  } catch {
    throw new ApiError(0, 'SIN_CONEXION', 'No se pudo conectar con la API. ¿Está corriendo?');
  }

  if (respuesta.status === 204) return undefined as T;
  const datos = (await respuesta.json().catch(() => null)) as
    (T & { error?: string; message?: string }) | null;

  if (!respuesta.ok) {
    throw new ApiError(
      respuesta.status,
      datos?.error ?? 'ERROR',
      datos?.message ?? `La API respondió ${respuesta.status}.`,
    );
  }
  return datos as T;
}

// --- Tipos que la API arma y que no viven en schemas -------------------------

export interface PublicConfig {
  llm: { mode: 'vertex' | 'foundry' | 'anthropic' | 'demo' };
  demoIdeas: { id: string; title: string; rawIdea: string }[];
  auth: { local: true; entraId: boolean; clerk: { publishableKey: string } | null };
}

export interface Session {
  token: string;
  user: PlatformUser;
}

export type ProjectWithRole = ProjectSummary & { role: ProjectRole };

/** Lo que espera el gate de una corrida detenida. */
export type PendingGate =
  | { type: 'answer-blockers'; stage: StageId; questions: OpenQuestion[] }
  | {
      type: 'approve-stage';
      stage: StageId;
      candidate: unknown;
      warnings: ConsistencyFinding[];
    };

/** En qué paso van los agentes de una corrida en proceso. */
export interface RunProgress {
  stage: StageId;
  step: 'specialist' | 'validating' | 'between';
  attempt: number;
}

export type RunDetail = RunSummary & {
  pending: PendingGate | null;
  progress?: RunProgress | null;
  /** En proceso pero sin avance hace rato: se puede reanudar. */
  stalled?: boolean;
  /** Si falló: el motivo y la etapa en la que estaba. Se puede reintentar desde ahí. */
  failure?: { error: string; stage: StageId | null; at: string } | null;
  /** Preguntas de V2 de toda la corrida: bloqueantes (con su respuesta) y diferibles. */
  questions?: OpenQuestion[];
};

/** Sugerencia estructurada del Copiloto. `changeRequest` es lo que se le pediría al agente. */
export interface CopilotSuggestion {
  kind: 'cambio' | 'riesgo' | 'pregunta';
  title: string;
  detail: string;
  changeRequest: string | null;
}

export interface CopilotMessage {
  id: string;
  projectId: string;
  role: 'user' | 'assistant';
  stage: StageId | null;
  content: string;
  suggestion: CopilotSuggestion | null;
  followUps: string[];
  authorId: string | null;
  createdAt: string;
}

export type ApprovalDecision =
  | { decision: 'approve'; comment?: string; edited?: unknown }
  | { decision: 'reject'; notes: string[] };

/** Fuentes del proyecto, numeradas como se citan, y su brief. */
export interface SourcesState {
  sources: ProjectSource[];
  links: ProjectLink[];
  brief: SourceBrief | null;
  /** Se agregaron o quitaron fuentes desde que se escribió el brief. */
  briefStale: boolean;
}

// --- Endpoints ---------------------------------------------------------------

export const api = {
  config: () => llamar<PublicConfig>('GET', '/config', undefined, { token: null }),

  register: (datos: { email: string; displayName: string; password: string }) =>
    llamar<Session>('POST', '/auth/registro', datos, { token: null }),
  login: (datos: { email: string; password: string }) =>
    llamar<Session>('POST', '/auth/sesion', datos, { token: null }),
  me: () => llamar<PlatformUser>('GET', '/auth/yo'),
  /** Canjea el token de Clerk por la sesión de Idealize (ID-195). */
  clerkExchange: (clerkToken: string) =>
    llamar<Session>('POST', '/auth/clerk', undefined, { token: clerkToken }),
  entraIdUrl: () => `${BASE}/auth/entra-id`,

  projects: () => llamar<{ projects: ProjectSummary[] }>('GET', '/proyectos'),
  /** Sin título, la API lo propone a partir de la idea. */
  createProject: (datos: { title?: string; rawIdea: string }) =>
    llamar<ProjectSummary>('POST', '/proyectos', datos),
  renameProject: (id: string, title: string, version: number) =>
    llamar<ProjectSummary>('PATCH', `/proyectos/${id}`, { title, version }),
  project: (id: string) => llamar<ProjectWithRole>('GET', `/proyectos/${id}`),

  members: (id: string) =>
    llamar<{ members: MemberWithUser[] }>('GET', `/proyectos/${id}/miembros`),
  invite: (id: string, datos: { email: string; role: Exclude<ProjectRole, 'owner'> }) =>
    llamar<unknown>('POST', `/proyectos/${id}/miembros`, datos),

  documents: (id: string) =>
    llamar<{ documents: ProjectDocument[] }>('GET', `/proyectos/${id}/documentos`),
  uploadDocument: (id: string, archivo: File) =>
    llamar<ProjectDocument>('POST', `/proyectos/${id}/documentos`, undefined, { archivo }),
  deleteDocument: (id: string, documentId: string) =>
    llamar<void>('DELETE', `/proyectos/${id}/documentos/${documentId}`),

  sources: (id: string) => llamar<SourcesState>('GET', `/proyectos/${id}/fuentes`),
  addLink: (id: string, url: string) =>
    llamar<ProjectLink>('POST', `/proyectos/${id}/enlaces`, { url }),
  deleteLink: (id: string, linkId: string) =>
    llamar<void>('DELETE', `/proyectos/${id}/enlaces/${linkId}`),
  writeBrief: (id: string) => llamar<SourceBrief>('POST', `/proyectos/${id}/fuentes/brief`),

  artifacts: (id: string) =>
    llamar<{ artifacts: ProjectArtifact[] }>('GET', `/proyectos/${id}/artefactos`),

  runs: (id: string) => llamar<{ runs: RunSummary[] }>('GET', `/proyectos/${id}/corridas`),
  startRun: (id: string) => llamar<RunSummary>('POST', `/proyectos/${id}/corridas`),
  restartRun: (id: string, runId: string) =>
    llamar<RunSummary>('POST', `/proyectos/${id}/corridas/${runId}/reanudacion`),
  run: (id: string, runId: string) =>
    llamar<RunDetail>('GET', `/proyectos/${id}/corridas/${runId}`),
  answer: (id: string, runId: string, answers: Record<string, string>) =>
    llamar<RunSummary>('POST', `/proyectos/${id}/corridas/${runId}/respuestas`, { answers }),
  decide: (id: string, runId: string, decision: ApprovalDecision) =>
    llamar<RunSummary>('POST', `/proyectos/${id}/corridas/${runId}/aprobacion`, decision),

  copilot: (id: string) =>
    llamar<{ messages: CopilotMessage[] }>('GET', `/proyectos/${id}/copiloto`),
  askCopilot: (id: string, datos: { message: string; stage: StageId | null }) =>
    llamar<{ question: CopilotMessage; reply: CopilotMessage }>(
      'POST',
      `/proyectos/${id}/copiloto`,
      datos,
    ),
};
