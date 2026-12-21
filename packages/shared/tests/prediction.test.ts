import { describe, expect, it } from 'vitest';
import { paginationQuerySchema, submitPredictionSchema } from '../src/prediction.js';

describe('shared prediction schemas', () => {
  it('validates submitPredictionSchema', () => {
    const parsed = submitPredictionSchema.parse({
      innings: 1,
      over: 4,
      bucket: '6-10',
    });
    expect(parsed).toEqual({ innings: 1, over: 4, bucket: '6-10' });
  });

  it('rejects invalid prediction bucket', () => {
    const res = submitPredictionSchema.safeParse({
      innings: 1,
      over: 2,
      bucket: '20+',
    });
    expect(res.success).toBe(false);
  });

  it('parses pagination defaults', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
  });
});
