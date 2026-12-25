import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchChatPanel } from '../src/components/MatchChatPanel';
import { useAuthStore } from '../src/store/auth';

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MatchChatPanel matchId="m1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Phase 6 MatchChatPanel', () => {
  beforeEach(() => {
    useAuthStore.getState().logout();
    vi.restoreAllMocks();
  });

  it('shows sign-in prompt for guests and renders chat history', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          messages: [
            {
              id: 'c1',
              matchId: 'm1',
              userId: 'u1',
              userName: 'ViratFan',
              userRole: 'fan',
              text: 'Go India!',
              createdAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
          chatEnabled: true,
        }),
      }),
    );

    renderPanel();

    await waitFor(() => {
      expect(screen.getByText('Go India!')).toBeInTheDocument();
      expect(screen.getByText(/sign in/i)).toBeInTheDocument();
    });
  });

  it('sends a message when authenticated and surfaces 422 moderation errors', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAuth('fan-token', {
      id: 'u1',
      name: 'Fan One',
      email: 'fan@example.com',
      role: 'fan',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          return {
            ok: false,
            status: 422,
            json: async () => ({
              error: { code: 'MODERATION_BLOCKED', message: 'Message blocked by abuse moderation' },
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            messages: [],
            nextCursor: null,
            chatEnabled: true,
          }),
        };
      }),
    );

    renderPanel();

    const input = await screen.findByLabelText(/chat message/i);
    await user.type(input, 'Blocked text');
    await user.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/blocked/i);
    });
  });
});
