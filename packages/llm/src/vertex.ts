import { FinishReason, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { getVercelOidcToken } from '@vercel/oidc';
import { IdentityPoolClient, type IdentityPoolClientOptions } from 'google-auth-library';
import { z } from 'zod';
import type { TokenUsage } from '@idealize/schemas';
import type { LlmRequest, LlmResponse, LlmTransport } from './transport.js';

export const VERTEX_DEFAULT_LOCATION = 'us';

/**
 * Federación de identidad de Vercel hacia Google Cloud: la función presenta su
 * token OIDC de Vercel, STS lo cambia por un token de Google y con él se hace
 * pasar por la cuenta de servicio. No hay llaves guardadas que roten o caduquen.
 */
export const VercelFederation = z.object({
  /** `projects/<número>/locations/global/workloadIdentityPools/<pool>/providers/<proveedor>`. */
  workloadIdentityProvider: z
    .string()
    .regex(
      /^projects\/\d+\/locations\/global\/workloadIdentityPools\/[^/]+\/providers\/[^/]+$/,
      'GCP_WORKLOAD_IDENTITY_PROVIDER debe tener la forma projects/<número>/locations/global/workloadIdentityPools/<pool>/providers/<proveedor>',
    ),
  serviceAccountEmail: z.email(),
});

export type VercelFederation = z.infer<typeof VercelFederation>;

export const VertexConfig = z.object({
  project: z.string().min(1),
  location: z.string().min(1).default(VERTEX_DEFAULT_LOCATION),
  /** Sin esto se usa ADC (`gcloud auth application-default login` en local). */
  vercelFederation: VercelFederation.optional(),
});

export type VertexConfig = z.infer<typeof VertexConfig>;

export type VertexGenerateContentClient = Pick<GoogleGenAI, 'models'>;

export function loadVertexConfig(
  env: Record<string, string | undefined> = process.env,
): VertexConfig {
  const project = env['GOOGLE_CLOUD_PROJECT'];
  if (!project) {
    throw new Error('LLM_PROVIDER=vertex requiere GOOGLE_CLOUD_PROJECT');
  }

  const provider = env['GCP_WORKLOAD_IDENTITY_PROVIDER'];
  const serviceAccount = env['GCP_SERVICE_ACCOUNT_EMAIL'];
  if (Boolean(provider) !== Boolean(serviceAccount)) {
    throw new Error(
      'La federación con Vercel necesita GCP_WORKLOAD_IDENTITY_PROVIDER y GCP_SERVICE_ACCOUNT_EMAIL juntas',
    );
  }

  return VertexConfig.parse({
    project,
    ...(env['GOOGLE_CLOUD_LOCATION'] ? { location: env['GOOGLE_CLOUD_LOCATION'] } : {}),
    ...(provider && serviceAccount
      ? {
          vercelFederation: {
            workloadIdentityProvider: provider,
            serviceAccountEmail: serviceAccount,
          },
        }
      : {}),
  });
}

/** Opciones del cliente de identidad externa; separadas para poder probarlas. */
export function vercelFederationOptions(
  federation: VercelFederation,
  getSubjectToken: () => Promise<string> = () => getVercelOidcToken(),
): IdentityPoolClientOptions {
  return {
    type: 'external_account',
    audience: `//iam.googleapis.com/${federation.workloadIdentityProvider}`,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${federation.serviceAccountEmail}:generateAccessToken`,
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    subject_token_supplier: { getSubjectToken },
  };
}

function createVertexClient(config: VertexConfig): GoogleGenAI {
  return new GoogleGenAI({
    vertexai: true,
    project: config.project,
    location: config.location,
    ...(config.vercelFederation
      ? {
          googleAuthOptions: {
            authClient: new IdentityPoolClient(vercelFederationOptions(config.vercelFederation)),
          },
        }
      : {}),
  });
}

function parseJsonOrNull(content: string | undefined): unknown {
  if (content === undefined) return null;
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return null;
  }
}

function requiredCount(value: number | undefined, field: string): number {
  if (value === undefined || !Number.isInteger(value) || value < 0) {
    throw new Error(`Vertex AI no devolvió un contador de tokens válido para ${field}`);
  }
  return value;
}

function thinkingLevel(effort: LlmRequest<z.ZodType>['effort']): ThinkingLevel {
  switch (effort) {
    case 'low':
      return ThinkingLevel.LOW;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
    case 'xhigh':
    case 'max':
      return ThinkingLevel.XHIGH;
  }
}

function tokenUsage(
  usage:
    | {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        cachedContentTokenCount?: number;
        thoughtsTokenCount?: number;
        toolUsePromptTokenCount?: number;
      }
    | undefined,
): TokenUsage {
  if (!usage) throw new Error('Vertex AI no devolvió metadatos de uso de tokens');

  const promptTokens = requiredCount(usage.promptTokenCount, 'promptTokenCount');
  const cacheReadInputTokens = usage.cachedContentTokenCount ?? 0;
  if (cacheReadInputTokens > promptTokens) {
    throw new Error('Vertex AI devolvió más tokens en caché que tokens de entrada');
  }

  return {
    inputTokens:
      promptTokens -
      cacheReadInputTokens +
      requiredCount(usage.toolUsePromptTokenCount ?? 0, 'toolUsePromptTokenCount'),
    outputTokens:
      requiredCount(usage.candidatesTokenCount, 'candidatesTokenCount') +
      requiredCount(usage.thoughtsTokenCount ?? 0, 'thoughtsTokenCount'),
    cacheCreationInputTokens: 0,
    cacheReadInputTokens,
  };
}

const REFUSAL_REASONS = new Set<FinishReason>([
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
  FinishReason.IMAGE_SAFETY,
  FinishReason.IMAGE_PROHIBITED_CONTENT,
]);

/**
 * Adapta el JSON Schema a lo que Gemini acepta. Con muchos `maxItems` en un
 * mismo esquema (el de A4 tiene decenas), Vertex responde 400 "Request
 * contains an invalid argument" sin más detalle. Se quitan y el tope queda
 * escrito en la descripción, para que el modelo lo siga viendo; el router
 * vuelve a validar la salida con Zod, así que el límite se sigue exigiendo.
 */
export function forGemini(nodo: unknown): unknown {
  if (Array.isArray(nodo)) return nodo.map(forGemini);
  if (nodo === null || typeof nodo !== 'object') return nodo;
  const { maxItems, ...resto } = nodo as Record<string, unknown>;
  const salida = Object.fromEntries(Object.entries(resto).map(([k, v]) => [k, forGemini(v)]));
  if (typeof maxItems === 'number') {
    const tope = `Máximo ${maxItems} elementos.`;
    salida.description = typeof salida.description === 'string' ? `${salida.description} ${tope}` : tope;
  }
  return salida;
}

/**
 * Gemini en Vertex AI. En local usa ADC (`gcloud auth application-default login`);
 * en Vercel, la federación OIDC (`GCP_WORKLOAD_IDENTITY_PROVIDER`).
 */
export class VertexTransport implements LlmTransport {
  private readonly client: VertexGenerateContentClient;

  constructor(
    private readonly config: VertexConfig,
    client?: VertexGenerateContentClient,
  ) {
    this.client = client ?? createVertexClient(config);
  }

  async send<TSchema extends z.ZodType>(
    request: LlmRequest<TSchema>,
  ): Promise<LlmResponse<z.infer<TSchema>>> {
    const responseJsonSchema = forGemini(
      z.toJSONSchema(request.outputSchema, { target: 'draft-7' }),
    ) as Record<string, unknown>;
    delete responseJsonSchema.$schema;

    const response = await this.client.models.generateContent({
      model: request.model,
      contents: request.userContent,
      config: {
        systemInstruction: request.system.map((block) => block.text).join('\n\n'),
        maxOutputTokens: request.maxTokens,
        thinkingConfig: { thinkingLevel: thinkingLevel(request.effort) },
        responseMimeType: 'application/json',
        responseJsonSchema,
      },
    });

    const finishReason = response.candidates?.[0]?.finishReason ?? null;
    const isRefusal =
      (finishReason !== null && REFUSAL_REASONS.has(finishReason)) ||
      response.promptFeedback?.blockReason !== undefined;
    const stopReason =
      finishReason === FinishReason.MAX_TOKENS
        ? 'max_tokens'
        : isRefusal
          ? 'refusal'
          : (finishReason?.toLowerCase() ?? null);

    return {
      parsedOutput: parseJsonOrNull(response.text) as z.infer<TSchema> | null,
      usage: tokenUsage(response.usageMetadata),
      stopReason,
      refusalCategory: isRefusal
        ? (finishReason ?? response.promptFeedback?.blockReason ?? 'blocked')
        : null,
      model: response.modelVersion ?? request.model,
    };
  }
}
