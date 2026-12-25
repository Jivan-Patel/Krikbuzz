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

describe('Phase 2 frontend match listing, centre & admin controls', () => {
  beforeEach(() => {
    useAuthStore.getState().logout();
    vi.restoreAllMocks();
  });

  it('renders real match cards and excludes SIMULATOR matches on HomePage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          matches: [
            {
              id: 'm1',
              title: 'India vs Australia',
              teamA: 'India',
              teamB: 'Australia',
              status: 'live',
              source: 'CRICKET_DATA',
              tournament: 'Border-Gavaskar',
              venue: null,
              oversLimit: 20,
              maxWickets: 10,
              currentInnings: 1,
              winner: null,
              resultText: null,
              simStatus: 'idle',
              simIntervalMs: 3000,
              syncEnabled: true,
              lastSyncedAt: new Date().toISOString(),
              syncError: null,
              statusNote: 'India batting',
              tossWinner: null,
              tossChoice: null,
              matchDate: null,
              bbbAvailable: false,
              innings: [
                {
                  inningsNumber: 1,
                  battingTeam: 'India',
                  bowlingTeam: 'Australia',
                  runs: 45,
                  wickets: 1,
                  overs: '4.2',
                  runRate: 10.38,
                  isCompleted: false,
                  targetRuns: null,
                },
              ],
            },
            {
              id: 'm-sim',
              title: 'Sim Match Hidden',
              teamA: 'Sim A',
              teamB: 'Sim B',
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
              statusNote: null,
              tossWinner: null,
              tossChoice: null,
              matchDate: null,
              bbbAvailable: false,
              innings: [],
            },
          ],
        }),
      }),
    );

    renderWithRouter('/');

    await waitFor(() => {
      expect(screen.getByText('India vs Australia')).toBeInTheDocument();
      expect(screen.getByText('CRICKET_DATA')).toBeInTheDocument();
      expect(screen.getAllByText(/45\/1/).length).toBeGreaterThan(0);
      expect(screen.queryByText('Sim Match Hidden')).not.toBeInTheDocument();
    });
  });

  it('renders MatchCentrePage scoreboard and commentary', async () => {
    vi.stubGlobal(
      'WebSocket',
      class MockWebSocket {
        onopen: (() => void) | null = null;
        onmessage: ((e: MessageEvent) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          match: {
            id: 'm1',
            title: 'India vs Australia',
            teamA: 'India',
            teamB: 'Australia',
            status: 'live',
            source: 'SIMULATOR',
            tournament: 'Demo Cup',
            venue: 'Wankhede',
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
                runs: 12,
                wickets: 0,
                overs: '1.0',
                runRate: 12,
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
            recentBalls: [
              {
                id: 'b1',
                matchId: 'm1',
                inningsId: 'inn1',
                seq: 1,
                over: 0,
                ballInOver: 1,
                batter: 'IND Opener 1',
                nonStriker: 'IND Opener 2',
                bowler: 'AUS Bowler 8',
                runs: 4,
                extraRuns: 0,
                totalRuns: 4,
                extraType: null,
                isWicket: false,
                wicketType: null,
                dismissedPlayer: null,
                isLegal: true,
                commentary: 'FOUR! Clean stroke!',
                createdAt: new Date().toISOString(),
              },
            ],
          },
        }),
      }),
    );

    renderWithRouter('/matches/m1');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'India vs Australia' })).toBeInTheDocument();
      expect(screen.getAllByText(/12\/0/).length).toBeGreaterThan(0);
      expect(screen.getByText('FOUR! Clean stroke!')).toBeInTheDocument();
    });
  });

  it('applies live WebSocket ball events and ignores duplicate seq', async () => {
    let activeSocket: {
      onopen: (() => void) | null;
      onmessage: ((e: { data: string }) => void) | null;
      close: () => void;
    } | null = null;

    vi.stubGlobal(
      'WebSocket',
      class MockWebSocket {
        onopen: (() => void) | null = null;
        onmessage: ((e: { data: string }) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor() {
          // eslint-disable-next-line @typescript-eslint/no-this-alias
          activeSocket = this;
        }
        close() {}
      },
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          match: {
            id: 'm1',
            title: 'India vs Australia',
            teamA: 'India',
            teamB: 'Australia',
            status: 'live',
            source: 'SIMULATOR',
            tournament: 'Demo Cup',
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
            recentBalls: [
              {
                id: 'b1',
                matchId: 'm1',
                inningsId: 'inn1',
                seq: 1,
                over: 0,
                ballInOver: 1,
                batter: 'IND Opener 1',
                nonStriker: 'IND Opener 2',
                bowler: 'AUS Bowler 8',
                runs: 4,
                extraRuns: 0,
                totalRuns: 4,
                extraType: null,
                isWicket: false,
                wicketType: null,
                dismissedPlayer: null,
                isLegal: true,
                commentary: 'First ball four',
                createdAt: new Date().toISOString(),
              },
            ],
          },
        }),
      }),
    );

    renderWithRouter('/matches/m1');
    await screen.findByText('First ball four');

    activeSocket!.onopen?.();

    const makeWsEvent = (seq: number, totalRuns: number, commentary: string) =>
      JSON.stringify({
        type: 'ball',
        matchId: 'm1',
        seq,
        inningsNumber: 1,
        ball: {
          id: `b${seq}`,
          matchId: 'm1',
          inningsId: 'inn1',
          seq,
          over: 0,
          ballInOver: seq,
          batter: 'IND Opener 1',
          nonStriker: 'IND Opener 2',
          bowler: 'AUS Bowler 8',
          runs: totalRuns,
          extraRuns: 0,
          totalRuns,
          extraType: null,
          isWicket: false,
          wicketType: null,
          dismissedPlayer: null,
          isLegal: true,
          commentary,
          createdAt: new Date().toISOString(),
        },
        scoreboard: {
          status: 'live',
          currentInnings: 1,
          runs: 10,
          wickets: 0,
          overs: '0.2',
          runRate: 30,
          targetRuns: null,
          strikerName: 'IND Opener 1',
          nonStrikerName: 'IND Opener 2',
          bowlerName: 'AUS Bowler 8',
          resultText: null,
        },
      });

    // Duplicate seq 1 must be ignored
    activeSocket!.onmessage?.({ data: makeWsEvent(1, 4, 'Duplicate ball one') });
    // New seq 2 must be applied
    activeSocket!.onmessage?.({ data: makeWsEvent(2, 6, 'SIX! Second ball!') });

    await waitFor(() => {
      expect(screen.getByText('SIX! Second ball!')).toBeInTheDocument();
      expect(screen.queryByText('Duplicate ball one')).not.toBeInTheDocument();
      expect(screen.getAllByText(/10\/0/).length).toBeGreaterThan(0);
    });

    // Truncated replay triggers authoritative REST snapshot refresh
    const callsBefore = (fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    activeSocket!.onmessage?.({
      data: JSON.stringify({
        type: 'sync_complete',
        matchId: 'm1',
        lastSeq: 200,
        truncated: true,
      }),
    });
    await waitFor(() => {
      expect((fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('triggers manual provider sync from AdminPage for admin users', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAuth('admin-token', {
      id: 'a1',
      name: 'Admin',
      email: 'admin@krikbuzz.local',
      role: 'admin',
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/admin/provider/sync')) {
        return { ok: true, json: async () => ({ synced: 12 }) };
      }
      if (url.includes('/api/admin/provider')) {
        return {
          ok: true,
          json: async () => ({
            source: 'CRICKET_DATA',
            configured: true,
            autoSyncEnabled: true,
            lastDiscoveryAt: new Date().toISOString(),
            lastError: null,
            quotaUsedToday: 2,
            quotaLimit: 100,
          }),
        };
      }
      if (url.endsWith('/api/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            user: { id: 'a1', name: 'Admin', email: 'admin@krikbuzz.local', role: 'admin' },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          matches: [],
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithRouter('/admin');

    const syncBtn = await screen.findByRole('button', { name: /sync real matches now/i });
    await user.click(syncBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/provider/sync'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });
});
