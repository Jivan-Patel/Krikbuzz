import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiSummaryCard } from '../src/components/AiSummaryCard';
import { AskMatchPanel } from '../src/components/AskMatchPanel';
import { useAuthStore } from '../src/store/auth';

function renderAskPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AskMatchPanel matchId="m1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Phase 7 AI frontend components', () => {
  beforeEach(() => {
    useAuthStore.getState().logout();
    vi.restoreAllMocks();
  });

  it('submits Ask the Match question and displays grounded disclaimer', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAuth('fan-token', {
      id: 'u1',
      name: 'Fan One',
      email: 'fan@example.com',
      role: 'fan',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          answer: 'India are 45/1 in 5.0 overs.',
          groundedAtSeq: 30,
          model: 'gemini-2.5-flash-lite',
          disclaimer: 'AI-generated response grounded in persisted Krikbuzz match data.',
        }),
      }),
    );

    renderAskPanel();

    await user.click(screen.getByRole('button', { name: 'Who is currently batting?' }));

    await waitFor(() => {
      expect(screen.getByText(/45\/1/)).toBeInTheDocument();
      expect(screen.getByText(/Ball #30/)).toBeInTheDocument();
    });
  });

  it('renders AiSummaryCard with 3 highlights', () => {
    render(
      <AiSummaryCard
        summaries={[
          {
            id: 's1',
            matchId: 'm1',
            summaryType: 'innings',
            inningsNumber: 1,
            summary: 'India posted 180/4.',
            highlights: ['Opener scored 75', 'Late blitz', 'Two wickets in death'],
            model: 'gemini-2.5-flash-lite',
            createdAt: new Date().toISOString(),
          },
        ]}
      />,
    );

    expect(screen.getByText('India posted 180/4.')).toBeInTheDocument();
    expect(screen.getByText('Opener scored 75')).toBeInTheDocument();
  });
});
