import { describe, expect, it } from 'vitest';
import {
  calculateRunRate,
  computeDeliveryOutcome,
  formatOvers,
  type ScoringInningsState,
} from '../../src/engine/scoring.js';

function baseState(overrides: Partial<ScoringInningsState> = {}): ScoringInningsState {
  return {
    inningsNumber: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extrasTotal: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    targetRuns: null,
    oversLimit: 20,
    maxWickets: 10,
    strikerName: 'Rohit',
    nonStrikerName: 'Gill',
    bowlerName: 'Starc',
    nextBatterName: 'Kohli',
    ...overrides,
  };
}

describe('cricket scoring engine', () => {
  it('formats overs in cricket notation and computes run rate', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(27)).toBe('4.3');
    expect(calculateRunRate(36, 24)).toBe(9);
    expect(calculateRunRate(0, 0)).toBe(0);
  });

  it('handles wides without advancing legalBalls or batter ballsFaced', () => {
    const out = computeDeliveryOutcome(baseState({ legalBalls: 2 }), {
      extraType: 'wide',
      extraRuns: 1,
    });

    expect(out.isLegal).toBe(false);
    expect(out.newLegalBalls).toBe(2);
    expect(out.newRuns).toBe(1);
    expect(out.newWides).toBe(1);
    expect(out.batterBallFaced).toBe(false);
    expect(out.bowlerRunsConceded).toBe(1);
    expect(out.nextStrikerName).toBe('Rohit');
  });

  it('handles no-balls with bat runs and swaps strike on odd bat runs', () => {
    const out = computeDeliveryOutcome(baseState(), {
      extraType: 'no_ball',
      extraRuns: 1,
      runs: 1,
    });

    expect(out.isLegal).toBe(false);
    expect(out.totalRuns).toBe(2);
    expect(out.newNoBalls).toBe(1);
    expect(out.batterBallFaced).toBe(true);
    expect(out.nextStrikerName).toBe('Gill');
    expect(out.nextNonStrikerName).toBe('Rohit');
  });

  it('handles leg-byes as legal deliveries without charging bowler runs', () => {
    const out = computeDeliveryOutcome(baseState({ legalBalls: 5 }), {
      extraType: 'leg_bye',
      extraRuns: 1,
    });

    expect(out.isLegal).toBe(true);
    expect(out.newLegalBalls).toBe(6);
    expect(out.overCompleted).toBe(true);
    expect(out.bowlerRunsConceded).toBe(0);
    // 1 leg-bye swaps strike (Gill on strike), then end-of-over swaps back (Rohit on strike)
    expect(out.nextStrikerName).toBe('Rohit');
    expect(out.nextNonStrikerName).toBe('Gill');
  });

  it('replaces dismissed batter on wicket and credits bowler for non-run-out', () => {
    const out = computeDeliveryOutcome(baseState({ legalBalls: 5 }), {
      isWicket: true,
      wicketType: 'bowled',
    });

    expect(out.newWickets).toBe(1);
    expect(out.bowlerWicketCredited).toBe(true);
    expect(out.dismissedPlayer).toBe('Rohit');
    expect(out.overCompleted).toBe(true);
    // Kohli replaces Rohit, then end-of-over swaps Gill to strike
    expect(out.nextStrikerName).toBe('Gill');
    expect(out.nextNonStrikerName).toBe('Kohli');
  });

  it('completes innings 2 when target is chased and computes wicket margin', () => {
    const out = computeDeliveryOutcome(
      baseState({
        inningsNumber: 2,
        runs: 148,
        wickets: 3,
        legalBalls: 110,
        targetRuns: 150,
      }),
      { runs: 4 },
    );

    expect(out.inningsCompleted).toBe(true);
    expect(out.matchCompleted).toBe(true);
    expect(out.winner).toBe('India');
    expect(out.resultText).toBe('India won by 7 wickets');
  });

  it('detects tied match when innings 2 ends 1 run below target', () => {
    const out = computeDeliveryOutcome(
      baseState({
        inningsNumber: 2,
        runs: 149,
        wickets: 9,
        legalBalls: 119,
        targetRuns: 150,
      }),
      { runs: 0 },
    );

    expect(out.inningsCompleted).toBe(true);
    expect(out.matchCompleted).toBe(true);
    expect(out.winner).toBeNull();
    expect(out.resultText).toBe('Match tied');
  });

  it('handles run-out of non-striker without crediting wicket to bowler', () => {
    const out = computeDeliveryOutcome(baseState({ legalBalls: 1 }), {
      isWicket: true,
      wicketType: 'run_out',
      dismissedPlayer: 'Gill',
    });

    expect(out.dismissedPlayer).toBe('Gill');
    expect(out.bowlerWicketCredited).toBe(false);
    expect(out.nextStrikerName).toBe('Rohit');
    expect(out.nextNonStrikerName).toBe('Kohli');
  });
});
