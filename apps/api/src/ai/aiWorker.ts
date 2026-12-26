import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env.js';
import { broadcastWsMessage } from '../lib/broadcast.js';
import { prisma } from '../lib/prisma.js';
import { getMatchDetail } from '../services/match.service.js';
import {
  buildBatchCommentaryPrompt,
  buildSummaryPrompt,
  PROMPT_VERSIONS,
  type BallCommentaryPromptItem,
} from './prompts.js';
import { AiProviderError, getAiProvider } from './provider.js';

const summaryJsonSchema = z.object({
  summary: z.string().min(10),
  highlights: z.array(z.string().min(3)).min(1).max(5),
});

const batchCommentarySchema = z.object({
  commentaries: z.record(z.string(), z.string().min(1)),
});

const MAX_BATCH_SIZE = 3;
const rpmWindow: number[] = [];

function getReservedInteractiveRpm(): number {
  return Math.max(2, Math.floor(env.GEMINI_MAX_RPM / 3));
}

function canConsumeAiRpm(kind: 'interactive' | 'commentary' = 'interactive'): boolean {
  const cutoff = Date.now() - 60_000;
  while (rpmWindow.length > 0 && rpmWindow[0]! <= cutoff) {
    rpmWindow.shift();
  }
  const limit =
    kind === 'commentary'
      ? Math.max(1, env.GEMINI_MAX_RPM - getReservedInteractiveRpm())
      : env.GEMINI_MAX_RPM;

  if (rpmWindow.length >= limit) {
    return false;
  }
  rpmWindow.push(Date.now());
  return true;
}

export function resetCommentaryRpmForTest(): void {
  rpmWindow.length = 0;
  commentaryQueue.length = 0;
  queuedKeys.clear();
}

export function formatTemplateCommentary(item: BallCommentaryPromptItem): string {
  if (item.isWicket) {
    return `${item.bowler} strikes! ${item.batter} is out (${item.wicketType ?? 'out'}), ${item.score} (${item.overs} ov).`;
  }
  if (item.extraType) {
    return `${item.extraType.replace('_', ' ')} (${item.extraRuns} extra) from ${item.bowler} to ${item.batter}; ${item.score} (${item.overs} ov).`;
  }
  if (item.runs === 4 || item.runs === 6) {
    return `${item.runs === 6 ? 'SIX!' : 'FOUR!'} ${item.batter} sends ${item.bowler} to the boundary; ${item.score} (${item.overs} ov).`;
  }
  if (item.runs === 0) {
    return `${item.batter} defends solidly off ${item.bowler} for no run; ${item.score} (${item.overs} ov).`;
  }
  return `${item.batter} picks up ${item.runs} run(s) off ${item.bowler}; ${item.score} (${item.overs} ov).`;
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

export async function processCommentaryBatch(
  requests: Array<{ matchId: string; ballSeq: number }>,
): Promise<void> {
  if (requests.length === 0) return;

  // Group by matchId while preserving order
  const byMatch = new Map<string, number[]>();
  for (const r of requests) {
    const arr = byMatch.get(r.matchId) ?? [];
    if (!arr.includes(r.ballSeq)) arr.push(r.ballSeq);
    byMatch.set(r.matchId, arr);
  }

  for (const [matchId, seqs] of byMatch) {
    const existingRows = await prisma.aiCommentary.findMany({
      where: { matchId, ballSeq: { in: seqs } },
      select: { ballSeq: true },
    });
    const existingSet = new Set(existingRows.map((r) => r.ballSeq));
    const pendingSeqs = seqs.filter((s) => !existingSet.has(s));
    if (pendingSeqs.length === 0) continue;

    const balls = await prisma.ball.findMany({
      where: { matchId, seq: { in: pendingSeqs } },
      orderBy: { seq: 'asc' },
      include: {
        match: { select: { title: true } },
        innings: { select: { id: true, inningsNumber: true } },
      },
    });
    if (balls.length === 0) continue;

    // Compute exact score/overs at each ball's own seq
    const inningsIds = Array.from(new Set(balls.map((b) => b.inningsId)));
    const maxSeq = balls[balls.length - 1]!.seq;
    const priorBalls = await prisma.ball.findMany({
      where: { matchId, inningsId: { in: inningsIds }, seq: { lte: maxSeq } },
      orderBy: { seq: 'asc' },
      select: { inningsId: true, seq: true, totalRuns: true, isWicket: true, isLegal: true },
    });

    const items: BallCommentaryPromptItem[] = balls.map((ball) => {
      let runsAtMoment = 0;
      let wicketsAtMoment = 0;
      let legalBallsAtMoment = 0;
      for (const pb of priorBalls) {
        if (pb.inningsId === ball.inningsId && pb.seq <= ball.seq) {
          runsAtMoment += pb.totalRuns;
          if (pb.isWicket) wicketsAtMoment += 1;
          if (pb.isLegal) legalBallsAtMoment += 1;
        }
      }
      const overs = `${Math.floor(legalBallsAtMoment / 6)}.${legalBallsAtMoment % 6}`;
      return {
        seq: ball.seq,
        title: ball.match.title,
        inningsNumber: ball.innings.inningsNumber,
        score: `${runsAtMoment}/${wicketsAtMoment}`,
        overs,
        batter: ball.batter,
        bowler: ball.bowler,
        runs: ball.runs,
        extraRuns: ball.extraRuns,
        extraType: ball.extraType,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType,
      };
    });

    const provider = getAiProvider();
    let llmLines: Record<string, string> = {};
    let usedModel = 'krikbuzz-template';

    if (
      provider &&
      provider.isConfigured() &&
      env.AI_COMMENTARY_ENABLED &&
      canConsumeAiRpm('commentary')
    ) {
      const { systemInstruction, prompt } = buildBatchCommentaryPrompt(items);
      try {
        const res = await provider.generate(prompt, {
          systemInstruction,
          responseMimeType: 'application/json',
          maxOutputTokens: 240,
          temperature: 0.4,
        });
        const parsed = batchCommentarySchema.safeParse(JSON.parse(res.text));
        if (parsed.success) {
          llmLines = parsed.data.commentaries;
          usedModel = res.model;
          await logAiUsage({
            feature: 'ball_commentary',
            model: res.model,
            promptVersion: PROMPT_VERSIONS.COMMENTARY,
            inputTokens: res.inputTokens,
            outputTokens: res.outputTokens,
            success: true,
          });
        } else {
          await logAiUsage({
            feature: 'ball_commentary',
            model: provider.model,
            promptVersion: PROMPT_VERSIONS.COMMENTARY,
            success: false,
            errorCode: 'AI_INVALID_JSON',
          });
        }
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

    for (const item of items) {
      const llmText = llmLines[String(item.seq)]?.trim();
      const text = llmText && llmText.length > 0 ? llmText : formatTemplateCommentary(item);
      const model = llmText && llmText.length > 0 ? usedModel : 'krikbuzz-template';

      try {
        await prisma.aiCommentary.create({
          data: {
            matchId,
            ballSeq: item.seq,
            text,
            model,
            promptVersion: PROMPT_VERSIONS.COMMENTARY,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          continue;
        }
        throw err;
      }

      await broadcastWsMessage({
        type: 'ai_commentary_generated',
        matchId,
        ballSeq: item.seq,
        text,
        model,
      });
    }
  }
}

export async function generateBallCommentaryJob(matchId: string, ballSeq: number): Promise<void> {
  await processCommentaryBatch([{ matchId, ballSeq }]);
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

  const matchRow = await prisma.match.findUnique({
    where: { id: matchId },
    select: { currentLoop: true },
  });
  const currentLoop = matchRow?.currentLoop ?? 1;

  const existing = await prisma.aiSummary.findFirst({
    where: { matchId, loopNumber: currentLoop, summaryType, inningsNumber },
    select: { id: true },
  });
  if (existing) return;

  if (!canConsumeAiRpm('interactive')) return;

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
        loopNumber: currentLoop,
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

const commentaryQueue: Array<{ matchId: string; ballSeq: number }> = [];
const queuedKeys = new Set<string>();
let drainingPromise: Promise<void> | null = null;

async function drainCommentaryQueue(): Promise<void> {
  while (commentaryQueue.length > 0) {
    const batch = commentaryQueue.splice(0, MAX_BATCH_SIZE);
    for (const item of batch) {
      queuedKeys.delete(`${item.matchId}:${item.ballSeq}`);
    }
    try {
      await processCommentaryBatch(batch);
    } catch {
      // Never crash background commentary drain
    }
  }
}

export function flushCommentaryQueue(): Promise<void> {
  if (!drainingPromise) {
    drainingPromise = drainCommentaryQueue().finally(() => {
      drainingPromise = null;
      if (commentaryQueue.length > 0 && env.NODE_ENV !== 'test') {
        void flushCommentaryQueue();
      }
    });
  }
  return drainingPromise;
}

export function enqueueBallCommentary(matchId: string, ballSeq: number): void {
  const key = `${matchId}:${ballSeq}`;
  if (!queuedKeys.has(key)) {
    queuedKeys.add(key);
    commentaryQueue.push({ matchId, ballSeq });
  }
  if (env.NODE_ENV === 'test') return;
  setImmediate(() => {
    void flushCommentaryQueue();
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
