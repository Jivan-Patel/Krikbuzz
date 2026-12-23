import { describe, expect, it, vi } from 'vitest';
import {
  CricketDataAdapter,
  oversDecimalToLegalBalls,
} from '../src/adapters/cricketDataAdapter.js';
import { ProviderRateLimitError } from '../src/adapters/types.js';
import { DailyQuotaGuard } from '../src/lib/quotaGuard.js';
import { IngestionWorker } from '../src/worker.js';

describe('CricketDataAdapter & Worker', () => {
  it('converts cricket overs decimals to legal balls accurately', () => {
    expect(oversDecimalToLegalBalls(0)).toBe(0);
    expect(oversDecimalToLegalBalls(4.3)).toBe(27);
    expect(oversDecimalToLegalBalls(20)).toBe(120);
  });

  it('normalizes currentMatches (live, upcoming, completed) and match_scorecard', async () => {
    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('currentMatches')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: [
              {
                id: 'ext-live',
                name: 'India vs England',
                matchType: 't20',
                status: 'India need 20 runs',
                teams: ['India', 'England'],
                score: [{ r: 130, w: 3, o: 16.4, inning: 'India Inning 1' }],
                bbbEnabled: false,
                matchStarted: true,
                matchEnded: false,
                venue: 'Wankhede',
              },
              {
                id: 'ext-upcoming',
                name: 'Australia vs Pakistan',
                matchType: 'odi',
                status: 'Match not started',
                teams: ['Australia', 'Pakistan'],
                bbbEnabled: false,
                matchStarted: false,
                matchEnded: false,
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes('match_scorecard')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              id: 'ext-live',
              name: 'India vs England',
              matchType: 't20',
              status: 'India need 20 runs',
              teams: ['India', 'England'],
              score: [{ r: 130, w: 3, o: 16.4, inning: 'India Inning 1' }],
              tossWinner: 'India',
              tossChoice: 'bat',
              bbbEnabled: false,
              matchStarted: true,
              matchEnded: false,
              scorecard: [
                {
                  inning: 'India Inning 1',
                  batting: [
                    {
                      batsman: { name: 'Rohit Sharma' },
                      dismissal: 'caught',
                      'dismissal-text': 'c Buttler b Archer',
                      r: 65,
                      b: 40,
                      '4s': 8,
                      '6s': 3,
                    },
                  ],
                  bowling: [
                    {
                      bowler: { name: 'Jofra Archer' },
                      o: 4,
                      r: 28,
                      w: 2,
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 },
        );
      }

      throw new Error(`Unexpected URL ${url}`);
    });

    const adapter = new CricketDataAdapter('test-key', 'https://api.cricapi.com/v1', mockFetch);
    const matches = await adapter.fetchMatches();
    expect(matches).toHaveLength(2);
    expect(matches[0]?.status).toBe('live');
    expect(matches[0]?.inningsSnapshots[0]?.legalBalls).toBe(100);
    expect(matches[1]?.status).toBe('upcoming');

    const result = await adapter.fetchMatchDeliveries('ext-live', { bbbEnabled: false });
    expect(result.tossWinner).toBe('India');
    expect(result.inningsSnapshots[0]?.battingCard?.[0]?.name).toBe('Rohit Sharma');
    expect(result.deliveries).toHaveLength(0);
    // Should NOT have called match_bbb when bbbEnabled is false
    expect(mockFetch).not.toHaveBeenCalledWith(
      expect.stringContaining('match_bbb'),
      expect.anything(),
    );
  });

  it('rejects malformed provider JSON payloads', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ status: 'failure' }), { status: 200 }));

    const adapter = new CricketDataAdapter('test-key', 'https://api.cricapi.com/v1', mockFetch);
    await expect(adapter.fetchMatches()).rejects.toThrow(/Invalid CricketData.org/);
  });

  it('throws ProviderRateLimitError on HTTP 429 and worker backs off', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('Too Many Requests', { status: 429 }));
    const adapter = new CricketDataAdapter('test-key', 'https://api.cricapi.com/v1', mockFetch);

    await expect(adapter.fetchMatches()).rejects.toBeInstanceOf(ProviderRateLimitError);

    const worker = new IngestionWorker(adapter, {
      apiUrl: 'http://localhost:4000',
      internalSecret: 'test-internal-secret',
      pollIntervalMs: 60000,
      dailyQuotaCap: 90,
    });

    await worker.syncOnce();
    await worker.syncOnce();
    // 1 direct call + 1 worker call; 2nd worker call skipped by backoffUntil
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('enforces DailyQuotaGuard cap', () => {
    const guard = new DailyQuotaGuard(2);
    expect(guard.canMakeRequest()).toBe(true);
    guard.recordRequest();
    guard.recordRequest();
    expect(guard.canMakeRequest()).toBe(false);
    expect(guard.getRemaining()).toBe(0);
  });
});
