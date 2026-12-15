import { FinishReason } from '@google/genai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AGENT_CONTRACTS } from '@idealize/schemas';
import {
  VertexTransport,
  VERTEX_DEFAULT_LOCATION,
  forGemini,
  loadVertexConfig,
  vercelFederationOptions,
  type LlmRequest,
  type VertexGenerateContentClient,
} from '../src/index.js';

type GenerateParams = Parameters<VertexGenerateContentClient['models']['generateContent']>[0];
type GenerateResponse = Awaited<
  ReturnType<VertexGenerateContentClient['models']['generateContent']>
>;

const request: LlmRequest<z.ZodType> = {
  agentId: 'V1_CONSISTENCY',
  model: 'gemini-3.8-flash',
  maxTokens: 1_000,
  effort: 'high',
  system: [
    { text: 'instrucciones estables', cacheable: true },
    { text: 'nota adicional', cacheable: false },
  ],
  userContent: 'datos de la corrida',
  outputSchema: z.object({ ok: z.boolean() }),
};

function stubClient(response: Record<string, unknown>) {
  const requests: GenerateParams[] = [];
  const client = {
    models: {
      generateContent: async (params: GenerateParams) => {
        requests.push(params);
        return response as unknown as GenerateResponse;
      },
    },
  } as VertexGenerateContentClient;
  return { client, requests };
}

describe('loadVertexConfig', () => {
  it('requiere el id de proyecto y usa us-central1 como región predeterminada', () => {
    expect(() => loadVertexConfig({})).toThrow(/GOOGLE_CLOUD_PROJECT/);
    expect(loadVertexConfig({ GOOGLE_CLOUD_PROJECT: 'arca-de-samuel' })).toEqual({
      project: 'arca-de-samuel',
      location: VERTEX_DEFAULT_LOCATION,
    });
  });

  const federacion = {
    GOOGLE_CLOUD_PROJECT: 'arca-de-samuel',
    GCP_WORKLOAD_IDENTITY_PROVIDER:
      'projects/893238633280/locations/global/workloadIdentityPools/vercel/providers/vercel',
    GCP_SERVICE_ACCOUNT_EMAIL: 'idealize-vercel@arca-de-samuel.iam.gserviceaccount.com',
  };

  it('arma la federación con Vercel cuando vienen el proveedor y la cuenta de servicio', () => {
    expect(loadVertexConfig(federacion).vercelFederation).toEqual({
      workloadIdentityProvider: federacion.GCP_WORKLOAD_IDENTITY_PROVIDER,
      serviceAccountEmail: federacion.GCP_SERVICE_ACCOUNT_EMAIL,
    });
  });

  it('exige las dos variables de la federación juntas y con forma válida', () => {
    expect(() =>
      loadVertexConfig({ ...federacion, GCP_SERVICE_ACCOUNT_EMAIL: undefined }),
    ).toThrow(/juntas/);
    expect(() =>
      loadVertexConfig({ ...federacion, GCP_WORKLOAD_IDENTITY_PROVIDER: 'vercel' }),
    ).toThrow(/projects\/<número>/);
  });
});

describe('vercelFederationOptions', () => {
  it('cambia el token OIDC de Vercel por uno de la cuenta de servicio', async () => {
    const opciones = vercelFederationOptions(
      {
        workloadIdentityProvider:
          'projects/893238633280/locations/global/workloadIdentityPools/vercel/providers/vercel',
        serviceAccountEmail: 'idealize-vercel@arca-de-samuel.iam.gserviceaccount.com',
      },
      async () => 'token-oidc',
    );

    expect(opciones.audience).toBe(
      '//iam.googleapis.com/projects/893238633280/locations/global/workloadIdentityPools/vercel/providers/vercel',
    );
    expect(opciones.subject_token_type).toBe('urn:ietf:params:oauth:token-type:jwt');
    expect(opciones.service_account_impersonation_url).toBe(
      'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/idealize-vercel@arca-de-samuel.iam.gserviceaccount.com:generateAccessToken',
    );
    await expect(
      opciones.subject_token_supplier?.getSubjectToken({} as never),
    ).resolves.toBe('token-oidc');
  });
});

describe('VertexTransport', () => {
  it('puede convertir a JSON Schema los contratos de los agentes', () => {
    for (const contract of Object.values(AGENT_CONTRACTS)) {
      expect(() => z.toJSONSchema(contract.output, { target: 'draft-7' })).not.toThrow();
    }
  });

  it('quita los maxItems que Vertex rechaza y deja el tope en la descripción', () => {
    const js = forGemini(
      z.toJSONSchema(
        z.object({ a: z.array(z.string()).min(1).max(3), b: z.array(z.number()).max(2).describe('Notas') }),
        { target: 'draft-7' },
      ),
    );
    const texto = JSON.stringify(js);
    expect(texto).not.toContain('maxItems');
    expect(js).toMatchObject({
      properties: {
        a: { minItems: 1, description: 'Máximo 3 elementos.' },
        b: { description: 'Notas Máximo 2 elementos.' },
      },
    });
    for (const contract of Object.values(AGENT_CONTRACTS)) {
      expect(JSON.stringify(forGemini(z.toJSONSchema(contract.output, { target: 'draft-7' })))).not.toContain(
        'maxItems',
      );
    }
  });

  it('envía salida JSON estructurada y registra el uso real de tokens', async () => {
    const { client, requests } = stubClient({
      text: '{"ok":true}',
      modelVersion: 'gemini-3.8-flash',
      candidates: [{ finishReason: FinishReason.STOP }],
      usageMetadata: {
        promptTokenCount: 100,
        cachedContentTokenCount: 20,
        candidatesTokenCount: 5,
        thoughtsTokenCount: 2,
        toolUsePromptTokenCount: 3,
      },
    });
    const transport = new VertexTransport(
      { project: 'arca-de-samuel', location: VERTEX_DEFAULT_LOCATION },
      client,
    );

    const response = await transport.send(request);

    expect(requests[0]).toMatchObject({
      model: 'gemini-3.8-flash',
      contents: 'datos de la corrida',
      config: {
        systemInstruction: 'instrucciones estables\n\nnota adicional',
        maxOutputTokens: 1_000,
        thinkingConfig: { thinkingLevel: 'HIGH' },
        responseMimeType: 'application/json',
        responseJsonSchema: {
          type: 'object',
          properties: { ok: { type: 'boolean' } },
          required: ['ok'],
          additionalProperties: false,
        },
      },
    });
    expect(response).toMatchObject({
      parsedOutput: { ok: true },
      usage: {
        inputTokens: 83,
        outputTokens: 7,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 20,
      },
      stopReason: 'stop',
      refusalCategory: null,
      model: 'gemini-3.8-flash',
    });
  });

  it('marca los límites de salida y no oculta una respuesta truncada', async () => {
    const { client } = stubClient({
      text: undefined,
      candidates: [{ finishReason: FinishReason.MAX_TOKENS }],
      usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4 },
    });
    const response = await new VertexTransport(
      { project: 'arca-de-samuel', location: VERTEX_DEFAULT_LOCATION },
      client,
    ).send(request);

    expect(response.parsedOutput).toBeNull();
    expect(response.stopReason).toBe('max_tokens');
  });

  it('falla explícitamente si Vertex no devuelve contadores necesarios', async () => {
    const { client } = stubClient({
      text: '{"ok":true}',
      usageMetadata: { candidatesTokenCount: 4 },
    });
    await expect(
      new VertexTransport(
        { project: 'arca-de-samuel', location: VERTEX_DEFAULT_LOCATION },
        client,
      ).send(request),
    ).rejects.toThrow(/promptTokenCount/);
  });
});
