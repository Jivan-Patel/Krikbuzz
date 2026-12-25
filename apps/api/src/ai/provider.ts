export interface AiGenerateOptions {
  systemInstruction?: string;
  responseMimeType?: 'text/plain' | 'application/json';
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface AiGenerateResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export class AiProviderError extends Error {
  public readonly code: string;
  public readonly isRateLimit: boolean;
  public readonly isTimeout: boolean;

  constructor(
    message: string,
    code: string,
    options?: { isRateLimit?: boolean; isTimeout?: boolean },
  ) {
    super(message);
    this.code = code;
    this.isRateLimit = Boolean(options?.isRateLimit);
    this.isTimeout = Boolean(options?.isTimeout);
  }
}

export interface AiProvider {
  readonly model: string;
  isConfigured(): boolean;
  generate(prompt: string, options?: AiGenerateOptions): Promise<AiGenerateResult>;
}

let activeProvider: AiProvider | null = null;

export function setAiProvider(provider: AiProvider | null): void {
  activeProvider = provider;
}

export function getAiProvider(): AiProvider | null {
  return activeProvider;
}
