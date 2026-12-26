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

const ENGLISH_ABUSE_TERMS = [
  'fuck',
  'fucker',
  'fucking',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'slut',
  'whore',
  'idiot',
];

const HINDI_HINGLISH_ABUSE_TERMS = [
  'chutiya',
  'chutiye',
  'madarchod',
  'maderchod',
  'bhenchod',
  'behenchod',
  'bhosdike',
  'bhosdi',
  'bsdk',
  'gandu',
  'harami',
  'haramkhor',
  'kamina',
  'kamine',
  'randi',
  'chinal',
  'laude',
];

const THREAT_PHRASES = [
  'kill yourself',
  'kys',
  'go die',
  'hope you die',
  'i will kill',
  'mar ja',
  'tujhe maar',
  'jaan se maar',
];

const DEVANAGARI_ABUSE_PATTERN =
  /(चूतिया|मादरचोद|बहनचोद|भोसड़ी|गांडू|हरामी|रंडी|मर जा|जान से मार)/;

const BLOCKED_PATTERNS = [...ENGLISH_ABUSE_TERMS, ...HINDI_HINGLISH_ABUSE_TERMS].map(
  (term) => new RegExp(`\\b${term}\\b`, 'i'),
);
const THREAT_PATTERNS = THREAT_PHRASES.map((phrase) => new RegExp(`\\b${phrase}\\b`, 'i'));
const URL_PATTERN = /(https?:\/\/|www\.)\S+/i;
const REPEATED_CHAR_PATTERN = /(.)\1{9,}/;

export function normalizeForModeration(raw: string): string[] {
  const lowered = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/!/g, 'i');

  const spaced = lowered
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Collapse runs of 2+ single-letter tokens separated by spaces ("f u c k you" -> "fuck you")
  const collapsedSpacedLetters = spaced.replace(
    /\b([a-z])(?:\s+([a-z])){2,}\b/g,
    (match) => match.replace(/\s+/g, ''),
  );

  // Check both exact double-letter form ("kill yourself") and collapsed-repeats form ("fuuck" -> "fuck")
  const collapsedRepeats = collapsedSpacedLetters.replace(/(.)\1+/g, '$1');
  return collapsedRepeats === collapsedSpacedLetters
    ? [collapsedSpacedLetters]
    : [collapsedSpacedLetters, collapsedRepeats];
}

export class LocalRuleModerator implements ChatModerator {
  async moderate(text: string): Promise<ModerationResult> {
    if (URL_PATTERN.test(text)) {
      return { allowed: false, reason: 'External links are not allowed in match chat' };
    }

    if (REPEATED_CHAR_PATTERN.test(text)) {
      return { allowed: false, reason: 'Message flagged as repetitive spam' };
    }

    if (DEVANAGARI_ABUSE_PATTERN.test(text)) {
      return { allowed: false, reason: 'Message blocked by abuse moderation' };
    }

    const variants = normalizeForModeration(text);

    for (const normalized of variants) {
      for (const pattern of THREAT_PATTERNS) {
        if (pattern.test(normalized)) {
          return { allowed: false, reason: 'Message blocked due to threat or self-harm content' };
        }
      }

      for (const pattern of BLOCKED_PATTERNS) {
        if (pattern.test(normalized)) {
          return { allowed: false, reason: 'Message blocked by abuse moderation' };
        }
      }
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
      // Fall back to LocalRuleModerator result when Gemini is unavailable or times out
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
