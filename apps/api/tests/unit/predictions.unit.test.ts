import { describe, expect, it } from 'vitest';
import {
  getBucketForRuns,
  isPredictionWindowOpen,
  scorePrediction,
} from '../../src/engine/predictions.js';

describe('prediction scoring & lock window', () => {
  it('maps runs to buckets at exact boundaries', () => {
    expect(getBucketForRuns(0)).toBe('0-5');
    expect(getBucketForRuns(5)).toBe('0-5');
    expect(getBucketForRuns(6)).toBe('6-10');
    expect(getBucketForRuns(10)).toBe('6-10');
    expect(getBucketForRuns(11)).toBe('11+');
  });

  it('awards 10 for exact, 3 for adjacent, and 0 for opposite ends', () => {
    expect(scorePrediction('0-5', 4)).toEqual({
      actualBucket: '0-5',
      pointsAwarded: 10,
      isExact: true,
      isAdjacent: false,
    });
    expect(scorePrediction('0-5', 8)).toEqual({
      actualBucket: '6-10',
      pointsAwarded: 3,
      isExact: false,
      isAdjacent: true,
    });
    expect(scorePrediction('11+', 7)).toEqual({
      actualBucket: '6-10',
      pointsAwarded: 3,
      isExact: false,
      isAdjacent: true,
    });
    expect(scorePrediction('0-5', 14)).toEqual({
      actualBucket: '11+',
      pointsAwarded: 0,
      isExact: false,
      isAdjacent: false,
    });
  });

  it('enforces server-authoritative over lock rules', () => {
    // Before first ball (legalBalls = 0), over 0 is open
    expect(
      isPredictionWindowOpen({
        matchStatus: 'live',
        currentInnings: 1,
        requestedInnings: 1,
        requestedOver: 0,
        legalBalls: 0,
        oversLimit: 20,
        isInningsCompleted: false,
      }).open,
    ).toBe(true);

    // Once over 0 has started (legalBalls = 1), over 0 is locked, over 1 is open
    expect(
      isPredictionWindowOpen({
        matchStatus: 'live',
        currentInnings: 1,
        requestedInnings: 1,
        requestedOver: 0,
        legalBalls: 1,
        oversLimit: 20,
        isInningsCompleted: false,
      }).open,
    ).toBe(false);

    expect(
      isPredictionWindowOpen({
        matchStatus: 'live',
        currentInnings: 1,
        requestedInnings: 1,
        requestedOver: 1,
        legalBalls: 1,
        oversLimit: 20,
        isInningsCompleted: false,
      }).open,
    ).toBe(true);
  });
});
