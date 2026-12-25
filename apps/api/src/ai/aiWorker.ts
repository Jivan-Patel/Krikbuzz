import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env.js';
import { broadcastWsMessage } from '../lib/broadcast.js';
import { prisma } from '../lib/prisma.js';
import { getMatchDetail } from '../services/match.service.js';
import { buildCommentaryPrompt, buildSummaryPrompt, PROMPT_VERSIONS } from './prompts.js';
import { AiProviderError, getAiProvider } from './provider.js';

const summaryJsonSchema = z.object({
  summary: z.string().min(10),
  highlights: z.array(z.string().min(3)).min(1).max(5),
});

const rpmWindow: number[] = [];

function canConsumeAiRpm(): boolean {
  const cutoff = Date.now() - 60_000;
  while (rpmWindow.length > 0 && rpmWindow[0]! <= cutoff) {
    rpmWindow.shift();
  }
  if (rpmWindow.length >= env.GEMINI_MAX_RPM) {
    return false;
  }
  rpmWindow.push(Date.now());
  return true;
}

export async function logAiUsage(params: {
  feature: string;
  model: string;
  promptVersion: string;
  inputTokens?: number;
  outputTokens?: number;
  success: boolean;
  errorCode?: string;
}): Promise<void> {
  try {
    await prisma.aiUsageLog.create({
      data: {
        feature: params.feature,
        model: params.model,
        promptVersion: params.promptVersion,
        inputTokens: params.inputTokens ?? 0,
        outputTokens: params.outputTokens ?? 0,
        success: params.success,
        errorCode: params.errorCode ?? null,
      },
    });
  } catch {
    // Never fail caller if usage logging fails
  }
}

export async function generateBallCommentaryJob(matchId: string, ballSeq: number): Promise<void> {
  const provider = getAiProvider();
  if (!provider || !provider.isConfigured() || !env.AI_COMMENTARY_ENABLED) {
    return;
  }

  const existing = await prisma.aiCommentary.findUnique({
    where: { matchId_ballSeq: { matchId, ballSeq } },
    select: { id: true },
  });
  if (existing) return;

  if (!canConsumeAiRpm()) return;

  const ball = await prisma.ball.findUnique({
    where: { matchId_seq: { matchId, seq: ballSeq } },
    include: {
      match: { select: { title: true } },
      innings: { select: { inningsNumber: true, runs: true, wickets: true, legalBalls: true } },
    },
  });
  if (!ball) return;

  const overs = `${Math.floor(ball.innings.legalBalls / 6)}.${ball.innings.legalBalls % 6}`;
  const { systemInstruction, prompt } = buildCommentaryPrompt({
    title: ball.match.title,
    inningsNumber: ball.innings.inningsNumber,
    score: `${ball.innings.runs}/${ball.innings.wickets}`,
    overs,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extraRuns: ball.extraRuns,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
  });

  try {
    const res = await provider.generate(prompt, {
      systemInstruction,
      maxOutputTokens: 120,
      temperature: 0.4,
    });

    await logAiUsage({
      feature: 'ball_commentary',
      model: res.model,
      promptVersion: PROMPT_VERSIONS.COMMENTARY,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      success: true,
    });

    try {
      await prisma.aiCommentary.create({
        data: {
          matchId,
          ballSeq,
          text: res.text,
          model: res.model,
          promptVersion: PROMPT_VERSIONS.COMMENTARY,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return;
      }
      throw err;
    }

    await broadcastWsMessage({
      type: 'ai_commentary_generated',
      matchId,
      ballSeq,
      text: res.text,
      model: res.model,
    });
  } catch (err) {
    await logAiUsage({
      feature: 'ball_commentary',
      model: provider.model,
      promptVersion: PROMPT_VERSIONS.COMMENTARY,
      success: false,
      errorCode: err instanceof AiProviderError ? err.code : 'AI_ERROR',
    });
  }
}

export async function generateSummaryJob(
  matchId: string,
  summaryType: 'innings' | 'match',
  inningsNumber: number | null,
): Promise<void> {
  const provider = getAiProvider();
  if (!provider || !provider.isConfigured()) {
    return;
  }

  const existing = await prisma.aiSummary.findFirst({
    where: { matchId, summaryType, inningsNumber },
    select: { id: true },
  });
  if (existing) return;

  if (!canConsumeAiRpm()) return;

  const detail = await getMatchDetail(matchId);
  const { systemInstruction, prompt } = buildSummaryPrompt(summaryType, detail);

  try {
    const res = await provider.generate(prompt, {
      systemInstruction,
      responseMimeType: 'application/json',
      maxOutputTokens: 350,
      temperature: 0.2,
    });

    const parsed = summaryJsonSchema.safeParse(JSON.parse(res.text));
    if (!parsed.success) {
      throw new AiProviderError('Invalid summary JSON from AI', 'AI_INVALID_JSON');
    }

    await logAiUsage({
      feature: 'match_summary',
      model: res.model,
      promptVersion: PROMPT_VERSIONS.SUMMARY,
      inputTokens: res.inputTokens,
      outputTokens: res.outputTokens,
      success: true,
    });

    const highlights = parsed.data.highlights.slice(0, 3);
    await prisma.aiSummary.create({
      data: {
        matchId,
        summaryType,
        inningsNumber,
        summary: parsed.data.summary,
        highlights,
        model: res.model,
        promptVersion: PROMPT_VERSIONS.SUMMARY,
      },
    });

    await broadcastWsMessage({
      type: 'ai_summary_generated',
      matchId,
      summaryType,
      inningsNumber,
      summary: parsed.data.summary,
      highlights,
      model: res.model,
    });
  } catch (err) {
    await logAiUsage({
      feature: 'match_summary',
      model: provider.model,
      promptVersion: PROMPT_VERSIONS.SUMMARY,
      success: false,
      errorCode: err instanceof AiProviderError ? err.code : 'AI_ERROR',
    });
  }
}

export function enqueueBallCommentary(matchId: string, ballSeq: number): void {
  if (env.NODE_ENV === 'test') return;
  setImmediate(() => {
    void generateBallCommentaryJob(matchId, ballSeq);
  });
}

export function enqueueSummary(
  matchId: string,
  summaryType: 'innings' | 'match',
  inningsNumber: number | null,
): void {
  if (env.NODE_ENV === 'test') return;
  setImmediate(() => {
    void generateSummaryJob(matchId, summaryType, inningsNumber);
  });
}
