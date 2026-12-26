import { useQuery } from '@tanstack/react-query';
import type { MatchStatus } from '@krikbuzz/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

const STATUS_FILTERS: Array<{ label: string; value?: MatchStatus }> = [
  { label: 'All', value: undefined },
  { label: 'Live', value: 'live' },
  { label: 'Upcoming', value: 'upcoming' },
  { label: 'Completed', value: 'completed' },
];

export function HomePage() {
  const [statusFilter, setStatusFilter] = useState<MatchStatus | undefined>(undefined);

  const matchesQuery = useQuery({
    queryKey: ['matches', statusFilter ?? 'all'],
    queryFn: () => api.listMatches(statusFilter),
    networkMode: 'offlineFirst',
    refetchInterval: 15000,
  });

  // Disable simulated matches in the public Match Centre by default
  const allMatches = matchesQuery.data?.matches ?? [];
  const demoMatch = allMatches.find((m) => m.id === 'demo');
  const realMatches = allMatches.filter((m) => m.source !== 'SIMULATOR');
  const liveTickerMatches = realMatches.filter((m) => m.status === 'live');

  return (
    <div className="space-y-5">
      {/* Top Editorial Title + Always-Live Demo Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-paper-200 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">
            Krikbuzz Live Matches
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Live scores, ball-by-ball commentary, over predictions, and match centre.
          </p>
        </div>

        {demoMatch && (
          <Link
            to="/matches/demo"
            className="inline-flex items-center gap-2.5 px-3 py-2 rounded bg-slate-900 text-white hover:bg-slate-800 transition-colors text-xs font-semibold shrink-0"
          >
            <span className="inline-flex items-center gap-1 text-red-400 uppercase tracking-wider font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />
              Demo
            </span>
            <span className="text-slate-200 truncate max-w-[180px]">{demoMatch.title}</span>
            {demoMatch.innings[0] && (
              <span className="font-mono score-nums text-emerald-400 font-bold">
                {demoMatch.innings[0].runs}/{demoMatch.innings[0].wickets}
              </span>
            )}
          </Link>
        )}
      </div>

      {/* Live Score Ticker Strip (when live real matches exist) */}
      {liveTickerMatches.length > 0 && (
        <section aria-label="Live scores ticker" className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
          {liveTickerMatches.map((m) => (
            <Link
              key={`ticker-${m.id}`}
              to={`/matches/${m.id}`}
              className="min-w-[240px] max-w-[270px] shrink-0 rounded bg-slate-900 text-white px-3.5 py-2.5 border border-slate-700 hover:border-emerald-600 transition-colors"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
                <span className="truncate pr-2">{m.tournament ?? 'Live Match'}</span>
                <span className="inline-flex items-center gap-1 text-red-400 font-bold uppercase shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500" aria-hidden="true" />
                  LIVE
                </span>
              </div>
              <div className="space-y-1 text-xs">
                {m.innings.length > 0 ? (
                  m.innings.map((inn) => (
                    <div key={inn.inningsNumber} className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100 truncate">{inn.battingTeam}</span>
                      <span className="font-mono score-nums font-bold text-white shrink-0">
                        {inn.runs}/{inn.wickets}{' '}
                        <span className="text-[11px] text-slate-400 font-normal">({inn.overs})</span>
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="font-semibold text-slate-200 truncate">{m.title}</div>
                )}
              </div>
            </Link>
          ))}
        </section>
      )}

      {/* Underlined Tab Filter Bar */}
      <div
        className="flex items-center gap-6 border-b border-paper-200"
        role="tablist"
        aria-label="Filter matches"
      >
        {STATUS_FILTERS.map((filter) => {
          const active = statusFilter === filter.value;
          return (
            <button
              key={filter.label}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setStatusFilter(filter.value)}
              className={`pb-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors ${
                active
                  ? 'border-turf-500 text-turf-600'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      {/* Match Directory Grid */}
      {matchesQuery.isLoading ? (
        <div className="rounded-md bg-white border border-paper-200 p-8 text-center text-sm text-slate-500">
          Loading matches...
        </div>
      ) : matchesQuery.isError ? (
        <div
          role="alert"
          className="rounded-md bg-red-50 border border-red-200 p-4 text-red-700 text-sm font-medium"
        >
          Unable to load matches right now. Please try again.
        </div>
      ) : realMatches.length === 0 ? (
        <div className="rounded-md bg-white border border-paper-200 p-8 text-center text-slate-500 text-sm">
          No real matches found for this filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {realMatches.map((match) => (
            <Link
              key={match.id}
              to={`/matches/${match.id}`}
              className="flex flex-col justify-between rounded-md bg-white border border-paper-200 hover:border-turf-500 p-4 transition-colors"
            >
              <div>
                <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-paper-100">
                  <span className="text-[11px] font-medium text-slate-500 truncate">
                    {match.tournament ?? match.venue ?? `${match.oversLimit} Overs`}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-paper-100 text-slate-600 border border-paper-200">
                      {match.source}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                        match.status === 'live'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : match.status === 'completed'
                            ? 'bg-slate-100 text-slate-700'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {match.status === 'live' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-red-600" aria-hidden="true" />
                      )}
                      {match.status}
                    </span>
                  </div>
                </div>

                <h2 className="text-sm font-bold text-slate-900 mb-2.5">{match.title}</h2>

                {match.innings.length > 0 ? (
                  <div className="space-y-1.5 text-sm">
                    {match.innings.map((inn) => (
                      <div key={inn.inningsNumber} className="flex items-center justify-between gap-2">
                        <span className="text-slate-700 font-semibold truncate">
                          {inn.battingTeam}
                        </span>
                        <span className="font-mono score-nums font-bold text-slate-900 shrink-0">
                          {inn.runs}/{inn.wickets}{' '}
                          <span className="text-xs text-slate-500 font-normal">
                            ({inn.overs} ov)
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-1 text-sm text-slate-700 font-medium">
                    <div>{match.teamA}</div>
                    <div>{match.teamB}</div>
                  </div>
                )}
              </div>

              <div className="mt-3 pt-2.5 border-t border-paper-100 flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-turf-700 truncate">
                  {match.resultText ?? match.statusNote ?? `${match.oversLimit} overs match`}
                </p>
                {match.lastSyncedAt && (
                  <span className="text-[10px] text-slate-400 shrink-0 score-nums">
                    {new Date(match.lastSyncedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
