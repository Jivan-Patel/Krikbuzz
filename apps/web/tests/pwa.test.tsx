import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AskMatchPanel } from '../src/components/AskMatchPanel';
import { showWicketNotification } from '../src/lib/notifications';
import { MatchCentrePage } from '../src/pages/MatchCentrePage';
import { useAuthStore } from '../src/store/auth';

describe('PWA notifications, offline stale scorecard, and HTTPS voice Ask', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().logout();
  });

  it('shows wicket notification via service worker registration and swallows errors', async () => {
    const showNotification = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('Notification', { permission: 'granted' });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue({ showNotification }),
      },
    });

    await showWicketNotification({
      batter: 'IND Opener 1',
      bowler: 'AUS Bowler 8',
      wicketType: 'bowled',
    });

    expect(showNotification).toHaveBeenCalledWith(
      'WICKET!',
      expect.objectContaining({
        body: 'IND Opener 1 out (bowled) b AUS Bowler 8',
        icon: '/icons/icon-192.png',
      }),
    );

    // Even if showNotification rejects, showWicketNotification must never throw
    showNotification.mockRejectedValueOnce(new Error('SW failed'));
    await expect(
      showWicketNotification({
        batter: 'IND Opener 2',
        bowler: 'AUS Bowler 9',
        wicketType: 'caught',
      }),
    ).resolves.toBeUndefined();
  });

  it('marks cached scorecard as Stale (Offline Cache) when offline', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    vi.stubGlobal(
      'WebSocket',
      class MockWs {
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
            title: 'Offline Cached Match',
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
                runs: 88,
                wickets: 2,
                overs: '10.0',
                runRate: 8.8,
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
          },
        }),
      }),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/matches/m1']}>
          <Routes>
            <Route path="/matches/:id" element={<MatchCentrePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Stale \(Offline Cache\)/i)).toBeInTheDocument();
      expect(screen.getByText(/88\/2/)).toBeInTheDocument();
    });

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  it('requires secure HTTPS context for voice Ask and submits transcript on HTTPS', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAuth('fan-token', {
      id: 'u1',
      name: 'Fan One',
      email: 'fan@example.com',
      role: 'fan',
    });

    class MockSpeechRecognition {
      lang = 'en-IN';
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null =
        null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        this.onresult?.({ results: [[{ transcript: 'What is the score?' }]] });
        this.onend?.();
      }
      stop() {}
    }
    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          answer: 'India: 88/2 in 10.0 overs.',
          groundedAtSeq: 60,
          model: 'krikbuzz-db',
          disclaimer: 'Factual answer.',
        }),
      }),
    );

    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AskMatchPanel matchId="m1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: /ask using voice/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/requires HTTPS/i);
    view.unmount();

    // Now on HTTPS (isSecureContext = true)
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AskMatchPanel matchId="m1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: /ask using voice/i }));
    await waitFor(() => {
      expect(screen.getByText(/88\/2 in 10.0 overs/)).toBeInTheDocument();
    });
  });
});
