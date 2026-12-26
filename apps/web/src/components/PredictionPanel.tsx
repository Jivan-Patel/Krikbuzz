import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PREDICTION_BUCKETS, type MatchDetailDto, type PredictionBucket } from '@krikbuzz/shared';
import { CheckCircle2, Lock } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiClientError } from '../lib/api';
import { useAuthStore } from '../store/auth';

interface PredictionPanelProps {
  match: MatchDetailDto;
}

export function PredictionPanel({ match }: PredictionPanelProps) {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeInnings =
    match.innings.find((i) => i.inningsNumber === match.currentInnings) ??
    match.innings[match.innings.length - 1];

  const [oversStr, ballsStr] = (activeInnings?.overs ?? '0.0').split('.');
  const currentOver = Number(oversStr ?? 0);
  const ballsInCurrentOver = Number(ballsStr ?? 0);
  const currentOverHasDeliveries = match.recentBalls.some(
    (b) => b.over === currentOver && b.inningsId === activeInnings?.id,
  );
  const targetOver =
    ballsInCurrentOver > 0 || currentOverHasDeliveries ? currentOver + 1 : currentOver;
  const isInOversLimit = targetOver < match.oversLimit;
  const isWindowOpen =
    match.status === 'live' &&
    Boolean(activeInnings && !activeInnings.isCompleted) &&
    isInOversLimit;
  const currentRuns = activeInnings?.runs ?? 0;

  const bucketProjection = (bucket: PredictionBucket): string => {
    if (bucket === '0-5') return `Score ${currentRuns}–${currentRuns + 5}`;
    if (bucket === '6-10') return `Score ${currentRuns + 6}–${currentRuns + 10}`;
    return `Score ${currentRuns + 11}+`;
  };

  const myPredictionsQuery = useQuery({
    queryKey: ['match', match.id, 'predictions', 'me'],
    queryFn: () => api.getMatchPredictionsMe(match.id),
    enabled: Boolean(user),
  });

  const submitMutation = useMutation({
    mutationFn: (bucket: PredictionBucket) =>
      api.submitPrediction(match.id, {
        innings: activeInnings!.inningsNumber,
        over: targetOver,
        bucket,
      }),
    onSuccess: () => {
      setErrorMsg(null);
      void queryClient.invalidateQueries({
        queryKey: ['match', match.id, 'predictions', 'me'],
      });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Failed to submit prediction');
    },
  });

  const existingForTarget = myPredictionsQuery.data?.predictions.find(
    (p) => p.inningsNumber === activeInnings?.inningsNumber && p.over === targetOver,
  );

  return (
    <section className="rounded-md bg-white border border-paper-200 overflow-hidden">
      <div className="px-4 py-2.5 bg-paper-50 border-b border-paper-200 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
            Over Prediction
          </h2>
          <p className="text-[11px] text-slate-500">
            {isInOversLimit
              ? `Inn ${activeInnings?.inningsNumber ?? 1}, Over ${targetOver + 1} • Exact 10 pts / Adj 3 pts`
              : `Inn ${activeInnings?.inningsNumber ?? 1} • Final over underway`}
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold uppercase ${isWindowOpen
            ? 'bg-turf-50 text-turf-700 border border-turf-500/30'
            : 'bg-paper-200 text-slate-600'
            }`}
        >
          {!isWindowOpen && <Lock className="w-3 h-3" aria-hidden="true" />}
          {isWindowOpen ? 'Open' : 'Locked'}
        </span>
      </div>

      <div className="p-4 space-y-3">
        {!user ? (
          <div className="rounded bg-paper-100 border border-paper-200 p-3 text-xs sm:text-sm text-slate-700">
            <Link to="/login" className="text-turf-600 font-semibold hover:underline">
              Sign in
            </Link>{' '}
            to submit over predictions and earn leaderboard points.
          </div>
        ) : (
          <>
            {errorMsg && (
              <div
                role="alert"
                className="rounded bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 font-medium"
              >
                {errorMsg}
              </div>
            )}

            {!isInOversLimit ? (
              <div className="rounded bg-paper-100 border border-paper-200 px-3.5 py-2.5 text-xs text-slate-600">
                Final over of Innings {activeInnings?.inningsNumber ?? 1} is underway — no further
                overs available to predict.
              </div>
            ) : existingForTarget ? (
              <div className="rounded bg-turf-50 border border-turf-500/30 px-3.5 py-2.5 flex items-center justify-between text-xs sm:text-sm">
                <div className="flex items-center gap-2 text-turf-700 font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Picked <strong>{existingForTarget.bucket} runs</strong> for Over {targetOver + 1}
                  </span>
                </div>
                <span className="text-[11px] uppercase font-bold text-slate-600">
                  {existingForTarget.status}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {PREDICTION_BUCKETS.map((bucket) => (
                  <button
                    key={bucket}
                    type="button"
                    aria-label={`${bucket} runs`}
                    disabled={!isWindowOpen || submitMutation.isPending}
                    onClick={() => submitMutation.mutate(bucket)}
                    className="py-2 px-2 rounded bg-paper-100 hover:bg-turf-500 hover:text-white disabled:opacity-45 disabled:hover:bg-paper-100 disabled:hover:text-slate-700 text-slate-800 border border-paper-300 transition-colors flex flex-col items-center gap-0.5"
                  >
                    <span className="text-xs sm:text-sm font-bold">{bucket} runs</span>
                    <span className="text-[10px] font-mono score-nums opacity-75">
                      {bucketProjection(bucket)}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {(myPredictionsQuery.data?.predictions?.length ?? 0) > 0 && (
              <div className="pt-2 border-t border-paper-100 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Your Match Picks
                </div>
                <div className="divide-y divide-paper-100 max-h-40 overflow-y-auto border border-paper-200 rounded">
                  {myPredictionsQuery.data!.predictions.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between text-xs px-3 py-1.5 bg-white"
                    >
                      <span className="text-slate-700">
                        Inn {p.inningsNumber} • Ov {p.over + 1}:{' '}
                        <strong className="text-slate-900">{p.bucket}</strong>
                      </span>
                      <span
                        className={`font-mono score-nums font-bold ${p.status === 'evaluated'
                          ? p.pointsAwarded > 0
                            ? 'text-turf-600'
                            : 'text-slate-400'
                          : p.status === 'void'
                            ? 'text-amber-600'
                            : 'text-slate-500'
                          }`}
                      >
                        {p.status === 'evaluated'
                          ? `+${p.pointsAwarded} pts`
                          : p.status === 'void'
                            ? 'Void'
                            : 'Pending'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
