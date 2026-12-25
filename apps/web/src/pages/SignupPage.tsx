import { useMutation } from '@tanstack/react-query';
import { signupSchema } from '@krikbuzz/shared';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { api, ApiClientError } from '../lib/api';
import { useAuthStore } from '../store/auth';

export function SignupPage() {
  const navigate = useNavigate();
  const { token, setAuth } = useAuthStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const signupMutation = useMutation({
    mutationFn: api.signup,
    onSuccess: (data) => {
      setAuth(data.token, data.user);
      navigate('/', { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Unable to create account. Please try again.');
      }
    },
  });

  if (token) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const parsed = signupSchema.safeParse({ name, email, password });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Invalid signup details');
      return;
    }

    signupMutation.mutate(parsed.data);
  };

  return (
    <div className="max-w-md mx-auto mt-8 rounded-md bg-white border border-paper-200 p-6 sm:p-8">
      <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mb-1">Create Account</h1>
      <p className="text-xs sm:text-sm text-slate-600 mb-5">
        Join Krikbuzz Live as a registered fan.
      </p>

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
          <label
            htmlFor="signup-name"
            className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1.5"
          >
            Name
          </label>
          <input
            id="signup-name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded bg-white border border-paper-300 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-turf-500"
            placeholder="Your name"
          />
        </div>

        <div>
          <label
            htmlFor="signup-email"
            className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1.5"
          >
            Email
          </label>
          <input
            id="signup-email"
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
            htmlFor="signup-password"
            className="block text-xs font-bold uppercase tracking-wide text-slate-700 mb-1.5"
          >
            Password
          </label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded bg-white border border-paper-300 px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-turf-500"
            placeholder="Minimum 8 characters"
          />
        </div>

        <button
          type="submit"
          disabled={signupMutation.isPending}
          className="w-full py-2.5 rounded text-sm font-bold bg-turf-500 hover:bg-turf-600 disabled:opacity-50 text-white transition-colors"
        >
          {signupMutation.isPending ? 'Creating account...' : 'Create Account'}
        </button>
      </form>

      <p className="mt-5 text-center text-xs sm:text-sm text-slate-600">
        Already have an account?{' '}
        <Link to="/login" className="text-turf-600 hover:underline font-semibold">
          Sign in
        </Link>
      </p>
    </div>
  );
}
