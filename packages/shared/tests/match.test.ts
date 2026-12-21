import { describe, expect, it } from 'vitest';
import { ballsQuerySchema, createMatchSchema, simulateActionSchema } from '../src/match.js';

describe('shared match schemas', () => {
  it('validates createMatchSchema with defaults', () => {
    const parsed = createMatchSchema.parse({
      teamA: 'Mumbai Indians',
      teamB: 'Chennai Super Kings',
    });

    expect(parsed.oversLimit).toBe(20);
    expect(parsed.maxWickets).toBe(10);
    expect(parsed.source).toBe('SIMULATOR');
    expect(parsed.simIntervalMs).toBe(3000);
  });

  it('rejects invalid simulation speed bounds', () => {
    expect(
      simulateActionSchema.safeParse({ action: 'set_speed', intervalMs: 100 }).success,
    ).toBe(false);
    expect(
      simulateActionSchema.safeParse({ action: 'start', intervalMs: 1500 }).success,
    ).toBe(true);
  });

  it('parses ballsQuerySchema defaults and coerced numbers', () => {
    const parsed = ballsQuerySchema.parse({ since: '12', limit: '50' });
    expect(parsed).toEqual({ since: 12, limit: 50 });
  });
});
