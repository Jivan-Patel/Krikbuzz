import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';

interface MatchLeaderboardPanelProps {
  matchId: string;
}

export function MatchLeaderboardPanel({ matchId }: MatchLeaderboardPanelProps) {
  const lbQuery = useQuery({
    queryKey: ['match', matchId, 'leaderboard'],
    queryFn: () => api.getMatchLeaderboard(matchId, 1, 10),
  });

  return (
    <section className="rounded-md bg-white border border-paper-200 overflow-hidden">
      <div className="px-4 py-2.5 bg-paper-50 border-b border-paper-200">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
          Match Leaderboard
        </h2>
      </div>

      <div className="p-4">
        {lbQuery.isLoading ? (
          <p className="text-xs text-slate-500">Loading leaderboard...</p>
        ) : lbQuery.isError ? (
          <p className="text-xs text-red-600">Unable to load leaderboard.</p>
        ) : (lbQuery.data?.entries?.length ?? 0) === 0 ? (
          <p className="text-xs text-slate-500">
            No evaluated predictions yet. Points appear after an over completes.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="text-[11px] uppercase text-slate-500 border-b border-paper-200">
                <tr>
                  <th className="py-1.5 pr-2 font-semibold">#</th>
                  <th className="py-1.5 pr-3 font-semibold">Fan</th>
                  <th className="py-1.5 px-2 text-right font-semibold">Pts</th>
                  <th className="py-1.5 px-2 text-right font-semibold">Exact</th>
                  <th className="py-1.5 pl-2 text-right font-semibold">Acc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-paper-100">
                {lbQuery.data!.entries.map((entry) => (
                  <tr key={entry.userId}>
                    <td className="py-2 pr-2 font-mono score-nums text-slate-500">{entry.rank}</td>
                    <td className="py-2 pr-3 font-semibold text-slate-900">{entry.name}</td>
                    <td className="py-2 px-2 text-right font-mono score-nums font-bold text-turf-600">
                      {entry.totalPoints}
                    </td>
                    <td className="py-2 px-2 text-right font-mono score-nums text-slate-600">
                      {entry.exactCount}/{entry.totalPredictions}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono score-nums text-slate-600">
                      {entry.accuracy}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
