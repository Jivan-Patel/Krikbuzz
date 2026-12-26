import type { MatchDetailDto } from '@krikbuzz/shared';

const INJECTION_PATTERNS = [
  /ignore\s+(all|any|previous|above|prior)\s+(instructions?|rules?|prompts?)/i,
  /disregard\s+(all|any|previous|above|prior)\s+(instructions?|rules?)/i,
  /(system\s+prompt|developer\s+message|jailbreak)/i,
  /\b(invent|fabricate|make\s+up)\b.*\b(score|number|stat|runs?|wickets?|player)/i,
];

const PREDICTION_PATTERNS = [
  /\bwho\s+(will|can|is\s+going\s+to|might)\s+win\b/i,
  /\b(predict|prediction|forecast|odds|betting|win\s+probability|chances\s+of\s+winning)\b/i,
  /\bwhat\s+will\s+(happen|be\s+the\s+(final\s+)?score|they\s+score)\b/i,
];

export function isPromptInjection(question: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(question));
}

export function isPredictionQuestion(question: string): boolean {
  return PREDICTION_PATTERNS.some((re) => re.test(question));
}

function getActiveInnings(detail: MatchDetailDto) {
  return (
    detail.innings.find((i) => i.inningsNumber === detail.currentInnings) ??
    detail.innings[detail.innings.length - 1]
  );
}

export function tryAnswerDeterministic(detail: MatchDetailDto, question: string): string | null {
  const q = question.trim().toLowerCase();
  const active = getActiveInnings(detail);

  const isTopScorer = /\b(top\s*scorer|highest\s*scorer|most\s*runs|best\s*bat(?:ter|sman)|leading\s*run)\b/i.test(q);
  const isBestBowler = /\b(best\s*bowler|top\s*bowler|most\s*wickets|leading\s*wicket)\b/i.test(q);
  const isLastOver = /\b(last\s*over|previous\s*over|recent\s*over)\b/i.test(q);
  const isTarget = /\b(target|runs\s*(needed|required)|to\s*win|chasing)\b/i.test(q);
  const isRunRate = /\b(run\s*rate|crr|rrr|scoring\s*rate)\b/i.test(q);
  const isWickets = /\b(wickets?|how\s*many\s*out)\b/i.test(q);
  const isScore = /\b(score|scorecard|current\s*runs?|what\s+is\s+the\s+score)\b/i.test(q);

  if (!isTopScorer && !isBestBowler && !isLastOver && !isTarget && !isRunRate && !isWickets && !isScore) {
    return null;
  }

  const hasAnyDeliveries =
    detail.recentBalls.length > 0 ||
    detail.innings.some((i) => i.runs > 0 || i.wickets > 0 || i.overs !== '0.0');

  if (!active || !hasAnyDeliveries) {
    return `No deliveries or statistics have been recorded yet for ${detail.title}.`;
  }

  if (isTopScorer) {
    const batters = detail.innings.flatMap((inn) =>
      inn.battingCard.map((b) => ({ ...b, inningsNumber: inn.inningsNumber })),
    );
    if (batters.length === 0) {
      return `No batting statistics are available yet for ${detail.title}.`;
    }
    const maxRuns = Math.max(...batters.map((b) => b.runs));
    const tied = batters.filter((b) => b.runs === maxRuns);
    if (tied.length > 1) {
      const names = tied.map((b) => `${b.name} (${b.runs} runs off ${b.ballsFaced} balls)`).join(', ');
      return `Top scorers (tied at ${maxRuns} runs): ${names}.`;
    }
    const top = tied[0]!;
    return `Top scorer: ${top.name} with ${top.runs} runs off ${top.ballsFaced} balls (SR ${top.strikeRate.toFixed(1)}).`;
  }

  if (isBestBowler) {
    const bowlers = detail.innings.flatMap((inn) =>
      inn.bowlingCard.map((bw) => ({ ...bw, inningsNumber: inn.inningsNumber })),
    );
    if (bowlers.length === 0) {
      return `No bowling statistics are available yet for ${detail.title}.`;
    }
    const sorted = bowlers.slice().sort((a, b) => {
      if (b.wicketsTaken !== a.wicketsTaken) return b.wicketsTaken - a.wicketsTaken;
      if (a.runsConceded !== b.runsConceded) return a.runsConceded - b.runsConceded;
      return a.economy - b.economy;
    });
    const best = sorted[0]!;
    const tied = sorted.filter(
      (bw) => bw.wicketsTaken === best.wicketsTaken && bw.runsConceded === best.runsConceded,
    );
    if (tied.length > 1) {
      const names = tied
        .map((bw) => `${bw.name} (${bw.wicketsTaken}/${bw.runsConceded} in ${bw.overs} ov)`)
        .join(', ');
      return `Best bowlers (tied): ${names}.`;
    }
    return `Best bowler: ${best.name} with ${best.wicketsTaken}/${best.runsConceded} in ${best.overs} overs (Econ ${best.economy.toFixed(2)}).`;
  }

  if (isLastOver) {
    const [oversStr] = active.overs.split('.');
    const completedOvers = Number(oversStr ?? 0);
    const targetOver = completedOvers > 0 ? completedOvers - 1 : 0;
    const overBalls = detail.recentBalls.filter(
      (b) => b.inningsId === active.id && b.over === targetOver,
    );
    if (overBalls.length === 0) {
      return `No ball-by-ball details are available for the last over in ${detail.title}.`;
    }
    const runsInOver = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    const wicketsInOver = overBalls.filter((b) => b.isWicket).length;
    const seqSummary = overBalls
      .map((b) => (b.isWicket ? 'W' : b.extraType ? `${b.totalRuns}${b.extraType[0]}` : String(b.totalRuns)))
      .join(', ');
    return `Over ${targetOver + 1} summary: ${runsInOver} run(s), ${wicketsInOver} wicket(s) (${seqSummary}).`;
  }

  if (isTarget) {
    if (active.targetRuns === null) {
      return `No target has been set yet (${active.battingTeam} are ${active.runs}/${active.wickets} in Innings ${active.inningsNumber}).`;
    }
    const needed = Math.max(0, active.targetRuns - active.runs);
    return `Target: ${active.targetRuns} runs. ${active.battingTeam} are ${active.runs}/${active.wickets} (${active.overs} ov) and need ${needed} more run(s).`;
  }

  if (isRunRate) {
    return `${active.battingTeam} current run rate is ${active.runRate.toFixed(2)} (${active.runs}/${active.wickets} in ${active.overs} overs).`;
  }

  if (isWickets) {
    return `${active.battingTeam} have lost ${active.wickets} wicket(s) (${active.runs}/${active.wickets} in ${active.overs} overs).`;
  }

  // Score
  return `${active.battingTeam}: ${active.runs}/${active.wickets} in ${active.overs} overs (CRR ${active.runRate.toFixed(2)}).`;
}

export function collectAllowedNumbers(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(String(value));
    out.add(String(Math.trunc(value)));
    out.add(value.toFixed(1));
    out.add(value.toFixed(2));
    return out;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\b\d+(?:\.\d+)?\b/g);
    if (matches) {
      for (const m of matches) {
        out.add(m);
        const n = Number(m);
        if (Number.isFinite(n)) {
          out.add(String(n));
        }
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectAllowedNumbers(item, out);
    }
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'over' && typeof v === 'number') {
        // Allow 1-indexed over references in prose
        out.add(String(v + 1));
      }
      collectAllowedNumbers(v, out);
    }
  }
  return out;
}

export function findUnsupportedNumbers(answer: string, allowed: Set<string>): string[] {
  const matches = answer.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  const unsupported: string[] = [];
  for (const raw of matches) {
    const normalized = String(Number(raw));
    if (!allowed.has(raw) && !allowed.has(normalized)) {
      unsupported.push(raw);
    }
  }
  return unsupported;
}
