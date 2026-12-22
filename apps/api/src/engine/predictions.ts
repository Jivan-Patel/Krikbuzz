import type { PredictionBucket } from '@krikbuzz/shared';
import type { PredictionBucket as PrismaPredictionBucket } from '@prisma/client';

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function toPrismaBucket(bucket: PredictionBucket): PrismaPredictionBucket {
  switch (bucket) {
    case '0-5':
      return 'ZERO_TO_FIVE';
    case '6-10':
      return 'SIX_TO_TEN';
    case '11+':
      return 'ELEVEN_PLUS';
  }
}

export function fromPrismaBucket(bucket: PrismaPredictionBucket): PredictionBucket {
  switch (bucket) {
    case 'ZERO_TO_FIVE':
      return '0-5';
    case 'SIX_TO_TEN':
      return '6-10';
    case 'ELEVEN_PLUS':
      return '11+';
  }
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export interface PredictionScoreResult {
  actualBucket: PredictionBucket;
  pointsAwarded: number;
  isExact: boolean;
  isAdjacent: boolean;
}

export function scorePrediction(
  predicted: PredictionBucket,
  actualRuns: number,
): PredictionScoreResult {
  const actualBucket = getBucketForRuns(actualRuns);
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);

  if (diff === 0) {
    return { actualBucket, pointsAwarded: 10, isExact: true, isAdjacent: false };
  }
  if (diff === 1) {
    return { actualBucket, pointsAwarded: 3, isExact: false, isAdjacent: true };
  }
  return { actualBucket, pointsAwarded: 0, isExact: false, isAdjacent: false };
}

export function isPredictionWindowOpen(params: {
  matchStatus: string;
  currentInnings: number;
  requestedInnings: number;
  requestedOver: number;
  legalBalls: number;
  oversLimit: number;
  isInningsCompleted: boolean;
}): { open: boolean; reason?: string } {
  if (params.matchStatus !== 'live') {
    return { open: false, reason: 'Predictions are only allowed for live matches' };
  }
  if (params.requestedInnings !== params.currentInnings) {
    return { open: false, reason: 'Predictions can only be submitted for the active innings' };
  }
  if (params.isInningsCompleted) {
    return { open: false, reason: 'Current innings is already completed' };
  }
  if (params.requestedOver < 0 || params.requestedOver >= params.oversLimit) {
    return { open: false, reason: 'Requested over is outside match overs limit' };
  }

  const currentOver = Math.floor(params.legalBalls / 6);
  // If no balls have been bowled yet in the innings (legalBalls === 0), over 0 is still open.
  // Once any legal ball is bowled in currentOver, predictions for over <= currentOver are locked.
  if (params.legalBalls === 0) {
    return { open: true };
  }

  if (params.requestedOver <= currentOver) {
    return { open: false, reason: 'Prediction window for this over is locked' };
  }

  return { open: true };
}
