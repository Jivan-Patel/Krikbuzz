import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';

export function LeaderboardPage() {
  const [page, setPage] = useState(1);

  const lbQuery = useQuery({
    queryKey: ['leaderboard', 'global', page],
    queryFn: () => api.getGlobalLeaderboard(page, 20),
  });

  const totalPages = Math.max(1, Math.ceil((lbQuery.data?.total ?? 0) / 20));

  return (
    <div className="space-y-5">
      <div className="border-b border-paper-200 pb-4">
        <div className="text-[11px] font-bold uppercase tracking-wider text-turf-700">
          Global Rankings
        </div>
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
          Prediction Leaderboard
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
          Top fans ranked by total over-prediction points across all matches.
        </p>
      </div>

      {lbQuery.data?.currentUserEntry && (
        <div className="rounded-md bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            Your Rank:{' '}
            <strong className="font-mono score-nums text-emerald-400">
              #{lbQuery.data.currentUserEntry.rank}
            </strong>
          </span>
          <span className="font-mono score-nums font-bold">
            {lbQuery.data.currentUserEntry.totalPoints} pts (
            {lbQuery.data.currentUserEntry.accuracy}% accuracy)
          </span>
        </div>
      )}

      <section className="rounded-md bg-white border border-paper-200 overflow-x-auto">
        {lbQuery.isLoading ? (
          <p className="p-6 text-sm text-slate-500">Loading leaderboard...</p>
        ) : lbQuery.isError ? (
          <p className="p-6 text-sm text-red-600 font-medium">Failed to load leaderboard.</p>
        ) : (lbQuery.data?.entries?.length ?? 0) === 0 ? (
          <p className="p-6 text-sm text-slate-500">No evaluated predictions yet.</p>
        ) : (
          <>
            <table className="w-full text-left text-sm">
              <thead className="bg-paper-50 text-[11px] uppercase text-slate-600 border-b border-paper-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Rank</th>
                  <th className="py-2.5 px-4 font-semibold">Fan</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Points</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Exact</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-paper-100">
                {lbQuery.data!.entries.map((entry) => (
                  <tr key={entry.userId} className="hover:bg-paper-100/50">
                    <td className="py-2.5 px-4 font-mono score-nums text-slate-500">
                      #{entry.rank}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{entry.name}</td>
                    <td className="py-2.5 px-3 text-right font-mono score-nums font-bold text-turf-700">
                      {entry.totalPoints}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono score-nums text-slate-600">
                      {entry.exactCount}/{entry.totalPredictions}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono score-nums text-slate-600">
                      {entry.accuracy}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="px-4 py-3 border-t border-paper-200 bg-paper-50 flex items-center justify-between text-xs text-slate-600">
              <span className="score-nums">
                Page {page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1 rounded bg-white border border-paper-300 disabled:opacity-40 text-slate-700 font-semibold hover:bg-paper-100"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 rounded bg-white border border-paper-300 disabled:opacity-40 text-slate-700 font-semibold hover:bg-paper-100"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
