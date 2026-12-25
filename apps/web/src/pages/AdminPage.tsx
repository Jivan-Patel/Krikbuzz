import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Shield } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiClientError } from '../lib/api';

export function AdminPage() {
  const queryClient = useQueryClient();
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const providerQuery = useQuery({
    queryKey: ['admin', 'provider'],
    queryFn: api.getProviderStatus,
    refetchInterval: 10000,
  });

  const matchesQuery = useQuery({
    queryKey: ['matches', 'admin'],
    queryFn: () => api.listMatches(),
    refetchInterval: 10000,
  });

  const syncNowMutation = useMutation({
    mutationFn: api.triggerProviderSync,
    onSuccess: (res) => {
      setErrorMsg(null);
      setStatusMsg(`Synchronized ${res.synced} real cricket matches from provider.`);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'provider'] });
      void queryClient.invalidateQueries({ queryKey: ['matches'] });
    },
    onError: (err) => {
      setStatusMsg(null);
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Manual sync failed');
    },
  });

  const toggleAutoSyncMutation = useMutation({
    mutationFn: (enabled: boolean) => api.toggleProviderAutoSync(enabled),
    onSuccess: () => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'provider'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Failed to toggle auto-sync');
    },
  });

  const provider = providerQuery.data;

  return (
    <div className="space-y-5">
      <section className="rounded-md bg-white border border-paper-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-paper-100 pb-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-amber-700 font-bold text-xs uppercase tracking-wider">
              <Shield className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Operations Console</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
              CricketData.org Integration
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncNowMutation.isPending}
              onClick={() => syncNowMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs sm:text-sm font-bold bg-turf-500 hover:bg-turf-600 disabled:opacity-50 text-white transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncNowMutation.isPending ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {syncNowMutation.isPending ? 'Syncing...' : 'Sync Real Matches Now'}
            </button>

            {provider && (
              <button
                type="button"
                disabled={toggleAutoSyncMutation.isPending}
                onClick={() => toggleAutoSyncMutation.mutate(!provider.autoSyncEnabled)}
                className={`px-3.5 py-2 rounded text-xs sm:text-sm font-bold border transition-colors ${
                  provider.autoSyncEnabled
                    ? 'bg-turf-50 text-turf-700 border-turf-500/40 hover:bg-turf-100'
                    : 'bg-paper-100 text-slate-700 border-paper-300 hover:bg-paper-200'
                }`}
              >
                Auto-Sync: {provider.autoSyncEnabled ? 'ON' : 'OFF'}
              </button>
            )}
          </div>
        </div>

        {statusMsg && (
          <div className="rounded bg-turf-50 border border-turf-500/30 px-3.5 py-2 text-xs sm:text-sm text-turf-800 font-medium">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div
            role="alert"
            className="rounded bg-red-50 border border-red-200 px-3.5 py-2 text-xs sm:text-sm text-red-700 font-medium"
          >
            {errorMsg}
          </div>
        )}

        {provider && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="rounded bg-paper-50 border border-paper-200 p-3">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Connection Status
              </div>
              <div
                className={`font-bold mt-0.5 ${
                  provider.configured ? 'text-turf-700' : 'text-red-600'
                }`}
              >
                {provider.configured ? 'Configured' : 'Missing API Key'}
              </div>
            </div>
            <div className="rounded bg-paper-50 border border-paper-200 p-3">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Last Discovery Sync
              </div>
              <div className="font-mono score-nums font-bold text-slate-900 mt-0.5">
                {provider.lastDiscoveryAt
                  ? new Date(provider.lastDiscoveryAt).toLocaleTimeString()
                  : 'Never'}
              </div>
            </div>
            <div className="rounded bg-paper-50 border border-paper-200 p-3">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Daily API Quota Used
              </div>
              <div className="font-mono score-nums font-bold text-slate-900 mt-0.5">
                {provider.quotaUsedToday} / {provider.quotaLimit}
              </div>
            </div>
            <div className="rounded bg-paper-50 border border-paper-200 p-3">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Last Sync Error
              </div>
              <div className="text-xs font-medium text-amber-800 mt-0.5 truncate">
                {provider.lastError ?? 'None'}
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-md bg-white border border-paper-200 overflow-hidden">
        <div className="px-4 py-2.5 bg-paper-50 border-b border-paper-200">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
            Synchronized Real Matches
          </h2>
        </div>

        {matchesQuery.isLoading ? (
          <p className="p-5 text-sm text-slate-500">Loading matches...</p>
        ) : (
          <div className="divide-y divide-paper-100">
            {(matchesQuery.data?.matches ?? [])
              .filter((m) => m.source !== 'SIMULATOR')
              .map((m) => (
                <div
                  key={m.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-paper-50"
                >
                  <div>
                    <Link
                      to={`/matches/${m.id}`}
                      className="font-bold text-sm text-slate-900 hover:text-turf-600 hover:underline"
                    >
                      {m.title}
                    </Link>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Status: <span className="uppercase font-semibold text-slate-700">{m.status}</span>{' '}
                      • Source: {m.source} • BBB: {m.bbbAvailable ? 'Yes' : 'Scorecard Only'}
                    </div>
                  </div>
                  <div className="text-xs font-mono score-nums text-slate-500">
                    {m.lastSyncedAt
                      ? `Synced ${new Date(m.lastSyncedAt).toLocaleTimeString()}`
                      : 'Pending'}
                  </div>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}
