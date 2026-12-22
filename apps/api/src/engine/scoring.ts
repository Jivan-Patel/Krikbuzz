import type { ExtraType, WicketType } from '@krikbuzz/shared';

export interface ScoringInningsState {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extrasTotal: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  targetRuns: number | null;
  oversLimit: number;
  maxWickets: number;
  strikerName: string;
  nonStrikerName: string;
  bowlerName: string;
  nextBatterName: string | null;
}

export interface DeliveryInput {
  runs?: number;
  extraRuns?: number;
  extraType?: ExtraType | null;
  isWicket?: boolean;
  wicketType?: WicketType | null;
  dismissedPlayer?: string | null;
  commentary?: string | null;
  externalEventId?: string | null;
  rawPayload?: unknown;
}

export interface DeliveryOutcome {
  isLegal: boolean;
  over: number;
  ballInOver: number;
  batRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  dismissalText: string | null;
  batterBallFaced: boolean;
  bowlerBallCredited: boolean;
  bowlerRunsConceded: number;
  bowlerWicketCredited: boolean;
  newRuns: number;
  newWickets: number;
  newLegalBalls: number;
  newExtrasTotal: number;
  newWides: number;
  newNoBalls: number;
  newByes: number;
  newLegByes: number;
  nextStrikerName: string | null;
  nextNonStrikerName: string | null;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  winner: string | null;
  resultText: string | null;
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completedOvers}.${balls}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return Number(((runs * 100) / ballsFaced).toFixed(2));
}

function buildDismissalText(wicketType: WicketType, bowlerName: string): string {
  switch (wicketType) {
    case 'bowled':
      return `b ${bowlerName}`;
    case 'caught':
      return `c & b ${bowlerName}`;
    case 'lbw':
      return `lbw b ${bowlerName}`;
    case 'stumped':
      return `st b ${bowlerName}`;
    case 'hit_wicket':
      return `hit wicket b ${bowlerName}`;
    case 'run_out':
      return 'run out';
  }
}

export function computeDeliveryOutcome(
  state: ScoringInningsState,
  input: DeliveryInput,
): DeliveryOutcome {
  const extraType = input.extraType ?? null;
  const isWicket = Boolean(input.isWicket);
  const wicketType: WicketType | null = isWicket ? (input.wicketType ?? 'caught') : null;

  let batRuns = input.runs ?? 0;
  let extraRuns = input.extraRuns ?? 0;

  if (batRuns < 0 || extraRuns < 0) {
    throw new Error('Runs and extraRuns must be non-negative');
  }

  if (extraType === 'wide') {
    batRuns = 0;
    if (extraRuns < 1) extraRuns = 1;
    if (isWicket && wicketType && !['stumped', 'run_out', 'hit_wicket'].includes(wicketType)) {
      throw new Error(`Invalid wicket type ${wicketType} on a wide`);
    }
  } else if (extraType === 'no_ball') {
    if (extraRuns < 1) extraRuns = 1;
    if (isWicket && wicketType && wicketType !== 'run_out') {
      throw new Error(`Invalid wicket type ${wicketType} on a no-ball`);
    }
  } else if (extraType === 'bye' || extraType === 'leg_bye') {
    batRuns = 0;
    if (extraRuns < 1) extraRuns = 1;
  } else {
    extraRuns = 0;
  }

  const isLegal = extraType !== 'wide' && extraType !== 'no_ball';
  const over = Math.floor(state.legalBalls / 6);
  const ballInOver = (state.legalBalls % 6) + 1;

  const totalRuns = batRuns + extraRuns;
  const newRuns = state.runs + totalRuns;
  const newWickets = state.wickets + (isWicket ? 1 : 0);
  const newLegalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const newExtrasTotal = state.extrasTotal + extraRuns;

  const newWides = state.wides + (extraType === 'wide' ? extraRuns : 0);
  const newNoBalls = state.noBalls + (extraType === 'no_ball' ? 1 : 0);
  const newByes = state.byes + (extraType === 'bye' ? extraRuns : 0);
  const newLegByes = state.legByes + (extraType === 'leg_bye' ? extraRuns : 0);

  // Batter stats: wides do not count as balls faced; no-balls/byes/leg-byes/normal do
  const batterBallFaced = extraType !== 'wide';
  // Bowler stats: byes & leg-byes are not charged as runs conceded to bowler
  const bowlerRunsConceded =
    extraType === 'bye' || extraType === 'leg_bye' ? 0 : batRuns + extraRuns;
  const bowlerWicketCredited = isWicket && wicketType !== 'run_out';

  // Strike rotation from runs completed
  const runsForCrossing =
    extraType === 'wide'
      ? Math.max(0, extraRuns - 1)
      : extraType === 'bye' || extraType === 'leg_bye'
        ? extraRuns
        : batRuns;

  let striker: string | null = state.strikerName;
  let nonStriker: string | null = state.nonStrikerName;

  if (runsForCrossing % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  let dismissedPlayer: string | null = null;
  let dismissalText: string | null = null;

  if (isWicket && wicketType) {
    const requestedDismissed =
      wicketType === 'run_out' && input.dismissedPlayer === state.nonStrikerName
        ? state.nonStrikerName
        : state.strikerName;
    dismissedPlayer = requestedDismissed;
    dismissalText = buildDismissalText(wicketType, state.bowlerName);

    const isAllOut = newWickets >= state.maxWickets;
    const replacement = isAllOut ? null : state.nextBatterName;
    if (striker === dismissedPlayer) {
      striker = replacement;
    } else if (nonStriker === dismissedPlayer) {
      nonStriker = replacement;
    }
  }

  const overCompleted = isLegal && newLegalBalls % 6 === 0;
  if (overCompleted) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const targetReached = state.targetRuns !== null && newRuns >= state.targetRuns;
  const allOut = newWickets >= state.maxWickets;
  const oversFinished = newLegalBalls >= state.oversLimit * 6;
  const inningsCompleted = targetReached || allOut || oversFinished;

  let matchCompleted = false;
  let winner: string | null = null;
  let resultText: string | null = null;

  if (state.inningsNumber === 2 && inningsCompleted && state.targetRuns !== null) {
    matchCompleted = true;
    if (newRuns >= state.targetRuns) {
      const wicketsRemaining = state.maxWickets - newWickets;
      winner = state.battingTeam;
      resultText = `${state.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
    } else if (newRuns === state.targetRuns - 1) {
      winner = null;
      resultText = 'Match tied';
    } else {
      const runsMargin = state.targetRuns - 1 - newRuns;
      winner = state.bowlingTeam;
      resultText = `${state.bowlingTeam} won by ${runsMargin} run${runsMargin === 1 ? '' : 's'}`;
    }
  }

  return {
    isLegal,
    over,
    ballInOver,
    batRuns,
    extraRuns,
    totalRuns,
    extraType,
    isWicket,
    wicketType,
    dismissedPlayer,
    dismissalText,
    batterBallFaced,
    bowlerBallCredited: isLegal,
    bowlerRunsConceded,
    bowlerWicketCredited,
    newRuns,
    newWickets,
    newLegalBalls,
    newExtrasTotal,
    newWides,
    newNoBalls,
    newByes,
    newLegByes,
    nextStrikerName: striker,
    nextNonStrikerName: nonStriker,
    overCompleted,
    inningsCompleted,
    matchCompleted,
    winner,
    resultText,
  };
}
