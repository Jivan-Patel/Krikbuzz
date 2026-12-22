import type { WicketType } from '@krikbuzz/shared';
import type { DeliveryInput } from '../engine/scoring.js';

const WICKET_TYPES_WEIGHTED: WicketType[] = [
  'caught',
  'caught',
  'bowled',
  'lbw',
  'run_out',
  'stumped',
];

export function generateSimulatedDelivery(
  batter: string,
  bowler: string,
  rng: () => number = Math.random,
): DeliveryInput {
  const roll = rng();

  if (roll < 0.36) {
    return {
      runs: 0,
      commentary: `Good length from ${bowler}, ${batter} defends solidly. Dot ball.`,
    };
  }
  if (roll < 0.68) {
    return {
      runs: 1,
      commentary: `${batter} works it into the gap for a quick single.`,
    };
  }
  if (roll < 0.77) {
    return {
      runs: 2,
      commentary: `Crisp placement by ${batter}, they come back for two.`,
    };
  }
  if (roll < 0.78) {
    return {
      runs: 3,
      commentary: `Driven deep into the outfield! Three runs taken.`,
    };
  }
  if (roll < 0.89) {
    return {
      runs: 4,
      commentary: `FOUR! ${batter} finds the boundary with a clean stroke off ${bowler}!`,
    };
  }
  if (roll < 0.94) {
    return {
      runs: 6,
      commentary: `SIX! ${batter} launches ${bowler} high over the ropes!`,
    };
  }
  if (roll < 0.96) {
    return {
      extraType: 'wide',
      extraRuns: 1,
      commentary: `Wide signalled by the umpire, ${bowler} strays down leg.`,
    };
  }
  if (roll < 0.97) {
    return {
      extraType: 'no_ball',
      extraRuns: 1,
      runs: rng() < 0.5 ? 1 : 0,
      commentary: `No-ball! ${bowler} oversteps the crease.`,
    };
  }
  if (roll < 0.98) {
    return {
      extraType: 'leg_bye',
      extraRuns: 1,
      commentary: `Off the pads, they sneak a leg-bye.`,
    };
  }

  const wicketType =
    WICKET_TYPES_WEIGHTED[Math.floor(rng() * WICKET_TYPES_WEIGHTED.length)] ?? 'caught';
  return {
    isWicket: true,
    wicketType,
    commentary: `WICKET! ${batter} is out (${wicketType.replace('_', ' ')}) off ${bowler}!`,
  };
}
