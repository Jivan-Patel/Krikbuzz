import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { useAuthStore } from '../src/store/auth';

function renderWithRouter(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Phase 5 frontend predictions & leaderboards', () => {
  beforeEach(() => {
    useAuthStore.getState().logout();
    vi.restoreAllMocks();
  });

  it('submits an over prediction for an authenticated fan', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAuth('fan-token', {
      id: 'u1',
      name: 'Fan One',
      email: 'fan@example.com',
      role: 'fan',
    });

    vi.stubGlobal(
      'WebSocket',
      class MockWebSocket {
        close() {}
      },
    );

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            user: { id: 'u1', name: 'Fan One', email: 'fan@example.com', role: 'fan' },
          }),
        };
      }
      if (url.includes('/predictions/me')) {
        return { ok: true, json: async () => ({ predictions: [] }) };
      }
      if (url.includes('/leaderboard')) {
        return { ok: true, json: async () => ({ entries: [], page: 1, limit: 10, total: 0 }) };
      }
      if (url.includes('/predictions') && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            prediction: {
              id: 'p1',
              userId: 'u1',
              matchId: 'm1',
              inningsNumber: 1,
              over: 1,
              bucket: '6-10',
              status: 'pending',
              actualRuns: null,
              pointsAwarded: 0,
              isExact: false,
              createdAt: new Date().toISOString(),
              evaluatedAt: null,
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          match: {
            id: 'm1',
            title: 'India vs Australia',
            teamA: 'India',
            teamB: 'Australia',
            status: 'live',
            source: 'SIMULATOR',
            tournament: null,
            venue: null,
            oversLimit: 20,
            maxWickets: 10,
            currentInnings: 1,
            winner: null,
            resultText: null,
            simStatus: 'running',
            simIntervalMs: 3000,
            syncEnabled: false,
            lastSyncedAt: null,
            syncError: null,
            innings: [
              {
                id: 'inn1',
                inningsNumber: 1,
                battingTeam: 'India',
                bowlingTeam: 'Australia',
                runs: 4,
                wickets: 0,
                overs: '0.1',
                runRate: 24,
                isCompleted: false,
                targetRuns: null,
                extrasTotal: 0,
                wides: 0,
                noBalls: 0,
                byes: 0,
                legByes: 0,
                strikerName: 'IND Opener 1',
                nonStrikerName: 'IND Opener 2',
                bowlerName: 'AUS Bowler 8',
                battingCard: [],
                bowlingCard: [],
              },
            ],
            recentBalls: [],
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithRouter('/matches/m1');

    const btn = await screen.findByRole('button', { name: '6-10 runs' });
    await user.click(btn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/matches/m1/predictions'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
        }),
      );
    });
  });

  it('renders global leaderboard rankings', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          entries: [
            {
              rank: 1,
              userId: 'u1',
              name: 'Top Fan',
              totalPoints: 23,
              totalPredictions: 3,
              exactCount: 2,
              adjacentCount: 1,
              accuracy: 67,
            },
          ],
          page: 1,
          limit: 20,
          total: 1,
        }),
      }),
    );

    renderWithRouter('/leaderboard');

    await waitFor(() => {
      expect(screen.getByText('Top Fan')).toBeInTheDocument();
      expect(screen.getByText('23')).toBeInTheDocument();
      expect(screen.getByText('67%')).toBeInTheDocument();
    });
  });

  it('shows the matching next unstarted over between overs and after a wide on ball 1', async () => {
    const { PredictionPanel } = await import('../src/components/PredictionPanel');
    const baseMatch = {
      id: 'm1',
      title: 'India vs Australia',
      teamA: 'India',
      teamB: 'Australia',
      status: 'live' as const,
      source: 'SIMULATOR' as const,
      tournament: null,
      venue: null,
      oversLimit: 5,
      maxWickets: 10,
      currentInnings: 1,
      winner: null,
      resultText: null,
      simStatus: 'running' as const,
      simIntervalMs: 3000,
      syncEnabled: false,
      lastSyncedAt: null,
      syncError: null,
      statusNote: null,
      tossWinner: null,
      tossChoice: null,
      matchDate: null,
      bbbAvailable: true,
      innings: [
        {
          id: 'inn1',
          inningsNumber: 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          runs: 6,
          wickets: 0,
          overs: '1.0',
          runRate: 6,
          isCompleted: false,
          targetRuns: null,
          extrasTotal: 0,
          wides: 0,
          noBalls: 0,
          byes: 0,
          legByes: 0,
          strikerName: 'A',
          nonStrikerName: 'B',
          bowlerName: 'C',
          battingCard: [],
          bowlingCard: [],
        },
      ],
      recentBalls: [],
    };

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PredictionPanel match={baseMatch} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Between overs (1.0, no deliveries in over 1): Over 2 (index 1) is open
    expect(screen.getByText(/Inn 1, Over 2/)).toBeInTheDocument();

    // Wide bowled in over 1 (overs still 1.0): immediately advances to Over 3 (index 2)
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PredictionPanel
            match={{
              ...baseMatch,
              recentBalls: [
                {
                  id: 'b-wide',
                  matchId: 'm1',
                  inningsId: 'inn1',
                  seq: 7,
                  over: 1,
                  ballInOver: 1,
                  batter: 'A',
                  nonStriker: 'B',
                  bowler: 'C',
                  runs: 0,
                  extraRuns: 1,
                  totalRuns: 1,
                  extraType: 'wide',
                  isWicket: false,
                  wicketType: null,
                  dismissedPlayer: null,
                  isLegal: false,
                  commentary: 'Wide',
                  createdAt: new Date().toISOString(),
                },
              ],
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText(/Inn 1, Over 3/)).toBeInTheDocument();
  });

  it('keeps other matches open for predictions when keyed by match id', async () => {
    useAuthStore.getState().setAuth('fan-token', {
      id: 'u1',
      name: 'Fan One',
      email: 'fan@example.com',
      role: 'fan',
    });
    const { PredictionPanel } = await import('../src/components/PredictionPanel');
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.includes('/matches/m1/predictions/me')) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              predictions: [
                {
                  id: 'p1',
                  userId: 'u1',
                  matchId: 'm1',
                  inningsNumber: 1,
                  over: 0,
                  bucket: '0-5',
                  status: 'pending',
                  actualRuns: null,
                  pointsAwarded: 0,
                  isExact: false,
                  createdAt: new Date().toISOString(),
                  evaluatedAt: null,
                },
              ],
            }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ predictions: [] }),
        });
      }),
    );

    const makeMatch = (id: string) => ({
      id,
      title: `Match ${id}`,
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'live' as const,
      source: 'SIMULATOR' as const,
      tournament: null,
      venue: null,
      oversLimit: 5,
      maxWickets: 10,
      currentInnings: 1,
      winner: null,
      resultText: null,
      simStatus: 'running' as const,
      simIntervalMs: 3000,
      syncEnabled: false,
      lastSyncedAt: null,
      syncError: null,
      statusNote: null,
      tossWinner: null,
      tossChoice: null,
      matchDate: null,
      bbbAvailable: true,
      chatEnabled: true,
      innings: [
        {
          id: `${id}-inn1`,
          inningsNumber: 1,
          battingTeam: 'Team A',
          bowlingTeam: 'Team B',
          runs: 0,
          wickets: 0,
          overs: '0.0',
          runRate: 0,
          isCompleted: false,
          targetRuns: null,
          extrasTotal: 0,
          wides: 0,
          noBalls: 0,
          byes: 0,
          legByes: 0,
          strikerName: 'A',
          nonStrikerName: 'B',
          bowlerName: 'C',
          battingCard: [],
          bowlingCard: [],
        },
      ],
      recentBalls: [],
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <PredictionPanel key="m1" match={makeMatch('m1')} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Picked/i)).toBeInTheDocument();
    });

    rerender(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <PredictionPanel key="m2" match={makeMatch('m2')} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '0-5 runs' })).toBeEnabled();
      expect(screen.getByText('Open')).toBeInTheDocument();
    });
  });
});
