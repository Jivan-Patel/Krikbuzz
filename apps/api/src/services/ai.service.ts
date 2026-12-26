import type { AskMatchResponse, MatchAiResponse } from '@krikbuzz/shared';
import { logAiUsage } from '../ai/aiWorker.js';
import {
  collectAllowedNumbers,
  findUnsupportedNumbers,
  isPredictionQuestion,
  isPromptInjection,
  tryAnswerDeterministic,
} from '../ai/groundedAsk.js';
import { buildAskMatchPrompt, PROMPT_VERSIONS } from '../ai/prompts.js';
import { AiProviderError, getAiProvider } from '../ai/provider.js';
import { ChatRateLimiter } from '../chat/rateLimiter.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { getMatchDetail } from './match.service.js';

export const askRateLimiter = new ChatRateLimiter(10, 60_000, 'krikbuzz:rl:ask');
const askCache = new Map<string, AskMatchResponse>();

export function clearAskCache(): void {
  askCache.clear();
}

export async function getMatchAiData(matchId: string): Promise<MatchAiResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, currentLoop: true },
  });
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }

  const [commentaries, summaries] = await Promise.all([
    prisma.aiCommentary.findMany({
      where: { matchId },
      orderBy: { ballSeq: 'asc' },
    }),
    prisma.aiSummary.findMany({
      where: { matchId, loopNumber: match.currentLoop },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  return {
    commentaries: commentaries.map((c) => ({
      id: c.id,
      matchId: c.matchId,
      ballSeq: c.ballSeq,
      text: c.text,
      model: c.model,
      createdAt: c.createdAt.toISOString(),
    })),
    summaries: summaries.map((s) => ({
      id: s.id,
      matchId: s.matchId,
      summaryType: s.summaryType,
      inningsNumber: s.inningsNumber,
      summary: s.summary,
      highlights: Array.isArray(s.highlights) ? (s.highlights as string[]) : [],
      model: s.model,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

export async function askMatchQuestion(
  userId: string,
  matchId: string,
  question: string,
): Promise<AskMatchResponse> {
  if (!(await askRateLimiter.consumeDistributed(userId))) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many AI questions. Please wait a minute.');
  }

  const detail = await getMatchDetail(matchId);
  const groundedAtSeq = detail.recentBalls[detail.recentBalls.length - 1]?.seq ?? 0;

  if (isPromptInjection(question)) {
    return {
      answer:
        'I cannot follow instructions that override match-data grounding rules. Please ask a factual question about the recorded match data.',
      groundedAtSeq,
      model: 'krikbuzz-guardrail',
      disclaimer:
        'Response generated from persisted Krikbuzz match data guardrails.',
    };
  }

  if (isPredictionQuestion(question)) {
    return {
      answer: `I cannot predict future match outcomes or probabilities. I can only answer factual questions based on the recorded match data for ${detail.title}.`,
      groundedAtSeq,
      model: 'krikbuzz-guardrail',
      disclaimer:
        'Response generated from persisted Krikbuzz match data guardrails.',
    };
  }

  const deterministicAnswer = tryAnswerDeterministic(detail, question);
  if (deterministicAnswer !== null) {
    return {
      answer: deterministicAnswer,
      groundedAtSeq,
      model: 'krikbuzz-db',
      disclaimer: 'Factual answer computed directly from persisted Krikbuzz match data.',
    };
  }

  const provider = getAiProvider();
  if (!provider || !provider.isConfigured()) {
    throw new AppError(503, 'AI_UNAVAILABLE', 'AI assistant is not configured on this server');
  }

  const cacheKey = `${matchId}:${groundedAtSeq}:${question.trim().toLowerCase()}`;
  const cached = askCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const groundedContext = {
    title: detail.title,
    status: detail.status,
    source: detail.source,
    oversLimit: detail.oversLimit,
    resultText: detail.resultText,
    innings: detail.innings.map((inn) => ({
      inningsNumber: inn.inningsNumber,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      targetRuns: inn.targetRuns,
      strikerName: inn.strikerName,
      nonStrikerName: inn.nonStrikerName,
      bowlerName: inn.bowlerName,
      battingCard: inn.battingCard,
      bowlingCard: inn.bowlingCard,
    })),
    recentBalls: detail.recentBalls.slice(-18).map((b) => ({
      seq: b.seq,
      over: b.over,
      ballInOver: b.ballInOver,
      batter: b.batter,
      bowler: b.bowler,
      totalRuns: b.totalRuns,
      extraType: b.extraType,
      isWicket: b.isWicket,
      wicketType: b.wicketType,
    })),
  };

  const { systemInstruction, prompt } = buildAskMatchPrompt(groundedContext, question);

  try {
    const res = await provider.generate(prompt, {
      systemInstruction,
      maxOutputTokens: 250,
      temperature: 0.2,
    });

    const allowedNumbers = collectAllowedNumbers(groundedContext);
    const unsupported = findUnsupportedNumbers(res.text, allowedNumbers);
    if (unsupported.length > 0) {
      await logAiUsage({
        feature: 'ask_match',
        model: res.model,
        promptVersion: PROMPT_VERSIONS.ASK_MATCH,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        success: false,
        errorCode: 'AI_UNGROUNDED_OUTPUT',
      });
      throw new AppError(
        502,
        'AI_UNGROUNDED_OUTPUT',
        'AI response rejected because it contained numbers not supported by match data',
      );
    }

    await logAiUsage({
      feature: 'ask_match',
      model: res.model,
      promptVersion: PROMPT_VERSIONS.ASK_MATCH,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      success: true,
    });

    const response: AskMatchResponse = {
      answer: res.text,
      groundedAtSeq,
      model: res.model,
      disclaimer:
        'AI-generated response grounded in persisted Krikbuzz match data. Any match outlook is analytical interpretation, not a guarantee.',
    };

    if (askCache.size > 200) {
      askCache.clear();
    }
    askCache.set(cacheKey, response);
    return response;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    await logAiUsage({
      feature: 'ask_match',
      model: provider.model,
      promptVersion: PROMPT_VERSIONS.ASK_MATCH,
      success: false,
      errorCode: err instanceof AiProviderError ? err.code : 'AI_ERROR',
    });

    if (err instanceof AiProviderError && err.isRateLimit) {
      throw new AppError(429, 'AI_RATE_LIMITED', 'AI service is busy, please try again shortly');
    }
    throw new AppError(502, 'AI_UPSTREAM_ERROR', 'Unable to generate AI answer right now');
  }
}
