import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

export function MyPredictionsPage() {
  const query = useQuery({
    queryKey: ['predictions', 'me'],
    queryFn: () => api.getMyPredictions(1, 30),
  });

  return (
    <div className="space-y-5">
      <div className="border-b border-paper-200 pb-4">
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
          My Prediction History
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
          Track your over-by-over picks and points earned.
        </p>
      </div>

      <section className="rounded-md bg-white border border-paper-200 overflow-hidden">
        {query.isLoading ? (
          <p className="p-6 text-sm text-slate-500">Loading predictions...</p>
        ) : query.isError ? (
          <p className="p-6 text-sm text-red-600 font-medium">Failed to load predictions.</p>
        ) : (query.data?.predictions?.length ?? 0) === 0 ? (
          <p className="p-6 text-sm text-slate-500">
            You have not submitted any predictions yet. Open a live match to play!
          </p>
        ) : (
          <div className="divide-y divide-paper-100">
            {query.data!.predictions.map((p) => (
              <div
                key={p.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm hover:bg-paper-50"
              >
                <div>
                  <Link
                    to={`/matches/${p.matchId}`}
                    className="font-bold text-slate-900 hover:text-turf-600 hover:underline"
                  >
                    {p.matchTitle ?? 'Match'}
                  </Link>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Innings {p.inningsNumber} • Over {p.over + 1} • Predicted:{' '}
                    <strong className="text-slate-800">{p.bucket}</strong>
                  </div>
                </div>

                <div className="text-right">
                  <span
                    className={`font-mono score-nums font-bold text-xs sm:text-sm ${
                      p.status === 'evaluated'
                        ? p.pointsAwarded > 0
                          ? 'text-turf-700'
                          : 'text-slate-400'
                        : p.status === 'void'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {p.status === 'evaluated'
                      ? `+${p.pointsAwarded} pts (${p.actualRuns} runs)`
                      : p.status.toUpperCase()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
