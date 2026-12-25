import { z } from 'zod';
import {
  AiProviderError,
  type AiGenerateOptions,
  type AiGenerateResult,
  type AiProvider,
} from './provider.js';

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(z.object({ text: z.string().optional() })).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().nonnegative().optional(),
      candidatesTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export class GeminiProvider implements AiProvider {
  public readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(
    apiKey: string | undefined,
    model = 'gemini-3.5-flash-lite',
    fetchImpl: typeof fetch = fetch,
  ) {
    this.apiKey = apiKey?.trim() || undefined;
    this.model = model;
    this.fetchImpl = fetchImpl;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async generate(prompt: string, options?: AiGenerateOptions): Promise<AiGenerateResult> {
    if (!this.apiKey) {
      throw new AiProviderError('Gemini API key is not configured', 'AI_NOT_CONFIGURED');
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: options?.temperature ?? 0.3,
        maxOutputTokens: options?.maxOutputTokens ?? 300,
        ...(options?.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
      },
    };

    if (options?.systemInstruction) {
      body.systemInstruction = {
        parts: [{ text: options.systemInstruction }],
      };
    }

    let res: Response;
    try {
      res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options?.timeoutMs ?? 6000),
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new AiProviderError('Gemini request timed out', 'AI_TIMEOUT', { isTimeout: true });
      }
      throw new AiProviderError('Gemini network request failed', 'AI_NETWORK_ERROR');
    }

    if (res.status === 429) {
      throw new AiProviderError('Gemini rate limit exceeded', 'AI_RATE_LIMITED', {
        isRateLimit: true,
      });
    }

    if (!res.ok) {
      throw new AiProviderError(`Gemini HTTP ${res.status}`, 'AI_HTTP_ERROR');
    }

    const raw = await res.json();
    const parsed = geminiResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AiProviderError('Invalid Gemini response structure', 'AI_INVALID_RESPONSE');
    }

    const text =
      parsed.data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim() ?? '';

    if (!text) {
      throw new AiProviderError('Empty response from Gemini', 'AI_EMPTY_RESPONSE');
    }

    return {
      text,
      model: this.model,
      inputTokens: parsed.data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: parsed.data.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }
}
