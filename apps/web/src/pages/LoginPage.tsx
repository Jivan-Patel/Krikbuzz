import { useMutation } from '@tanstack/react-query';
import { loginSchema } from '@krikbuzz/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { api, ApiClientError } from '../lib/api';
import { useAuthStore } from '../store/auth';

export function LoginPage() {
  const navigate = useNavigate();
  const { token, setAuth } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loginMutation = useMutation({
    mutationFn: api.login,
    onSuccess: (data) => {
      setAuth(data.token, data.user);
      navigate('/', { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Unable to sign in. Please try again.');
      }
    },
  });

  if (token) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid login details');
      return;
    }

    loginMutation.mutate(parsed.data);
  };

  return (
    <div className="max-w-md mx-auto mt-8 rounded-md bg-white border border-paper-200 p-6 sm:p-8">
      <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mb-1">Sign In</h1>
      <p className="text-xs sm:text-sm text-slate-600 mb-5">Welcome back to Krikbuzz Live.</p>

      {errorMsg && (
        <div
          role="alert"
          className="mb-4 rounded bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs sm:text-sm text-red-700 font-medium"
        >
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1.5">
            Email
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded bg-white border border-paper-300 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-turf-500"
            placeholder="you@example.com"
          />
        </div>

        <div>
          <label
            htmlFor="login-password"
            className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1.5"
          >
            Password
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded bg-white border border-paper-300 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-turf-500"
            placeholder="••••••••"
          />
        </div>

        <button
          type="submit"
          disabled={loginMutation.isPending}
          className="w-full py-2.5 rounded text-sm font-bold bg-turf-500 hover:bg-turf-600 disabled:opacity-50 text-white transition-colors"
        >
          {loginMutation.isPending ? 'Signing in...' : 'Sign In'}
        </button>
      </form>

      <p className="mt-5 text-center text-xs sm:text-sm text-slate-600">
        New to Krikbuzz Live?{' '}
        <Link to="/signup" className="text-turf-600 hover:underline font-semibold">
          Create an account
        </Link>
      </p>
    </div>
  );
}
