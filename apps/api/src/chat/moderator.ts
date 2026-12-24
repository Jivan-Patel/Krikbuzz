import { z } from 'zod';
import { logAiUsage } from '../ai/aiWorker.js';
import { buildModerationPrompt, PROMPT_VERSIONS } from '../ai/prompts.js';
import { getAiProvider } from '../ai/provider.js';
import { env } from '../config/env.js';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

export interface ChatModerator {
  moderate(text: string): Promise<ModerationResult>;
}

const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'slut',
  'whore',
  'idiot',
  'scam',
];

const BLOCKED_PATTERNS = BLOCKED_TERMS.map((term) => new RegExp(`\\b${term}\\b`, 'i'));
const URL_PATTERN = /(https?:\/\/|www\.)\S+/i;
const REPEATED_CHAR_PATTERN = /(.)\1{9,}/;

export class LocalRuleModerator implements ChatModerator {
  async moderate(text: string): Promise<ModerationResult> {
    for (const pattern of BLOCKED_PATTERNS) {
      if (pattern.test(text)) {
        return { allowed: false, reason: 'Message blocked by abuse moderation' };
      }
    }

    if (URL_PATTERN.test(text)) {
      return { allowed: false, reason: 'External links are not allowed in match chat' };
    }

    if (REPEATED_CHAR_PATTERN.test(text)) {
      return { allowed: false, reason: 'Message flagged as repetitive spam' };
    }

    return { allowed: true };
  }
}

const moderationJsonSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().optional(),
});

export class HybridChatModerator implements ChatModerator {
  private readonly local = new LocalRuleModerator();

  async moderate(text: string): Promise<ModerationResult> {
    const localResult = await this.local.moderate(text);
    if (!localResult.allowed) {
      return localResult;
    }

    const provider = getAiProvider();
    if (!env.GEMINI_CHAT_MODERATION || !provider || !provider.isConfigured()) {
      return { allowed: true };
    }

    try {
      const { systemInstruction, prompt } = buildModerationPrompt(text);
      const res = await provider.generate(prompt, {
        systemInstruction,
        responseMimeType: 'application/json',
        maxOutputTokens: 80,
        temperature: 0,
        timeoutMs: 2500,
      });

      const parsed = moderationJsonSchema.safeParse(JSON.parse(res.text));
      await logAiUsage({
        feature: 'chat_moderation',
        model: res.model,
        promptVersion: PROMPT_VERSIONS.MODERATION,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        success: parsed.success,
        errorCode: parsed.success ? undefined : 'AI_INVALID_JSON',
      });

      if (!parsed.success) {
        return { allowed: true };
      }
      return parsed.data;
    } catch {
      // Fail open to LocalRuleModerator when Gemini is unavailable or times out
      return { allowed: true };
    }
  }
}

let activeModerator: ChatModerator = new HybridChatModerator();

export function getChatModerator(): ChatModerator {
  return activeModerator;
}

export function setChatModerator(moderator: ChatModerator): void {
  activeModerator = moderator;
}
