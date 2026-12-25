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

describe('Phase 1 frontend auth & routing', () => {
  beforeEach(() => {
    useAuthStore.getState().logout();
    vi.restoreAllMocks();
  });

  it('shows validation error on invalid login form submission', async () => {
    const user = userEvent.setup();
    renderWithRouter('/login');

    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/invalid email/i);
  });

  it('submits valid signup form and stores auth state', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          token: 'fake-jwt-token',
          user: { id: 'u1', name: 'John', email: 'john@example.com', role: 'fan' },
        }),
      }),
    );

    renderWithRouter('/signup');

    await user.type(screen.getByLabelText(/name/i), 'John');
    await user.type(screen.getByLabelText(/email/i), 'john@example.com');
    await user.type(screen.getByLabelText(/password/i), 'securePassword123');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(useAuthStore.getState().token).toBe('fake-jwt-token');
      expect(useAuthStore.getState().user?.role).toBe('fan');
    });
  });

  it('redirects unauthenticated users away from /admin to /login', () => {
    renderWithRouter('/admin');
    expect(screen.getByRole('heading', { name: /sign in/i })).toBeInTheDocument();
  });

  it('blocks fan users from /admin and redirects home', () => {
    useAuthStore.getState().setAuth('fan-token', {
      id: 'u1',
      name: 'Fan',
      email: 'fan@example.com',
      role: 'fan',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ matches: [] }),
      }),
    );

    renderWithRouter('/admin');
    expect(screen.getByRole('heading', { name: /krikbuzz live matches/i })).toBeInTheDocument();
  });

  it('renders 404 page with link back home', () => {
    renderWithRouter('/non-existent-route');
    expect(screen.getByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to home/i })).toHaveAttribute('href', '/');
  });
});
