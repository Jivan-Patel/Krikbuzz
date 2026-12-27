import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Bell, BellOff, Wifi, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AiSummaryCard } from '../components/AiSummaryCard';
import { AskMatchPanel } from '../components/AskMatchPanel';
import { MatchChatPanel } from '../components/MatchChatPanel';
import { MatchLeaderboardPanel } from '../components/MatchLeaderboardPanel';
import { PredictionPanel } from '../components/PredictionPanel';
import { useMatchSocket } from '../hooks/useMatchSocket';
import { api } from '../lib/api';
import { showWicketNotification } from '../lib/notifications';

type MainTab = 'commentary' | 'scorecard' | 'summary';
type MobileTab = 'commentary' | 'scorecard' | 'predict' | 'chat' | 'ask' | 'summary';

function ballBadgeClass(ball: { isWicket: boolean; runs: number; extraType: string | null }) {
  if (ball.isWicket) return 'bg-red-600 text-white';
  if (ball.runs === 6) return 'bg-violet-700 text-white';
  if (ball.runs === 4) return 'bg-blue-700 text-white';
  if (ball.extraType) return 'bg-amber-500 text-slate-950';
  if (ball.runs === 0) return 'bg-gray-200 text-slate-700';
  return 'bg-slate-800 text-white';
}

function ballChipLabel(ball: {
  isWicket: boolean;
  runs: number;
  totalRuns: number;
  extraType: string | null;
}) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.totalRuns}Wd`;
  if (ball.extraType === 'noball') return `${ball.totalRuns}Nb`;
  if (ball.runs === 0 && ball.totalRuns === 0) return '•';
  return String(ball.totalRuns);
}

export function MatchCentrePage() {
  const { id } = useParams<{ id: string }>();
  const [mainTab, setMainTab] = useState<MainTab>('commentary');
  const [mobileTab, setMobileTab] = useState<MobileTab>('commentary');

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const matchQuery = useQuery({
    queryKey: ['match', id],
    queryFn: () => api.getMatch(id!),
    enabled: Boolean(id),
    networkMode: 'offlineFirst',
    refetchInterval: (query) => {
      const m = query.state.data?.match;
      if (!m || m.status !== 'live' || !isOnline) return false;
      return wsStatus === 'reconnecting' || wsStatus === 'disconnected' ? 5000 : false;
    },
  });

  const initialLastSeq =
    matchQuery.data?.match.recentBalls[matchQuery.data.match.recentBalls.length - 1]?.seq ?? 0;

  const [wicketAlerts, setWicketAlerts] = useState(false);

  const handleWicketAlert = useCallback(
    (ball: { batter: string; bowler: string; wicketType: string | null }) => {
      if (!wicketAlerts) return;
      void showWicketNotification(ball);
    },
    [wicketAlerts],
  );

  const toggleWicketAlerts = async () => {
    if (typeof Notification === 'undefined') return;
    if (wicketAlerts) {
      setWicketAlerts(false);
      return;
    }
    if (Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;
    }
    if (Notification.permission === 'granted') {
      setWicketAlerts(true);
    }
  };

  const wsStatus = useMatchSocket(
    id,
    matchQuery.data?.match.status === 'live',
    initialLastSeq,
    handleWicketAlert,
  );

  const aiQuery = useQuery({
    queryKey: ['match', id, 'ai'],
    queryFn: () => api.getMatchAi(id!),
    enabled: Boolean(id),
  });

  const aiCommentaryBySeq = new Map(
    (aiQuery.data?.commentaries ?? []).map((c) => [c.ballSeq, c]),
  );

  if (matchQuery.isLoading) {
    return (
      <div className="rounded-md bg-white border border-paper-200 p-8 text-center text-sm text-slate-500">
        Loading match centre...
      </div>
    );
  }

  if (matchQuery.isError || !matchQuery.data) {
    return (
      <div className="space-y-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-turf-600 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Matches
        </Link>
        <div
          role="alert"
          className="rounded-md bg-red-50 border border-red-200 p-4 text-red-700 text-sm font-medium"
        >
          Match not found or failed to load.
        </div>
      </div>
    );
  }

  const { match } = matchQuery.data;
  const activeInnings =
    match.innings.find((i) => i.inningsNumber === match.currentInnings) ??
    match.innings[match.innings.length - 1];
  const recentStrip = match.recentBalls.slice(-8);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 hover:text-turf-600 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> All Matches
        </Link>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">
            {match.source === 'SIMULATOR' ? 'Demo Match' : `Feed: ${match.source}`}
          </span>
          {match.source !== 'SIMULATOR' && match.lastSyncedAt && (
            <span className="hidden sm:inline score-nums">
              • Synced {new Date(match.lastSyncedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>

      {/* Broadcast Scorebug */}
      <section className="rounded-md bg-slate-900 text-white border border-slate-700 border-b-2 border-b-emerald-600 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-slate-400">
              {match.tournament ?? `${match.oversLimit} Overs`}
              {match.venue ? ` • ${match.venue}` : ''}
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
              {match.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {match.status === 'live' && typeof Notification !== 'undefined' && (
              <button
                type="button"
                onClick={() => void toggleWicketAlerts()}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold border transition-colors ${
                  wicketAlerts
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                }`}
              >
                {wicketAlerts ? (
                  <>
                    <Bell className="w-3.5 h-3.5" aria-hidden="true" /> Wicket Alerts ON
                  </>
                ) : (
                  <>
                    <BellOff className="w-3.5 h-3.5" aria-hidden="true" /> Wicket Alerts
                  </>
                )}
              </button>
            )}

            {match.status === 'live' && (
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs font-semibold ${
                  wsStatus === 'connected'
                    ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-700/60'
                    : 'bg-amber-950/70 text-amber-300 border border-amber-700/60'
                }`}
              >
                {wsStatus === 'connected' ? (
                  <>
                    <Wifi className="w-3 h-3" aria-hidden="true" /> Live WS
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3" aria-hidden="true" />{' '}
                    {wsStatus === 'reconnecting' ? 'Reconnecting...' : 'Fallback Poll'}
                  </>
                )}
              </span>
            )}

            {!isOnline && (
              <span
                role="status"
                className="px-2 py-1 rounded text-[11px] font-bold uppercase bg-amber-950/80 text-amber-300 border border-amber-600/60"
              >
                Stale (Offline Cache)
              </span>
            )}

            <span
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-bold uppercase ${
                match.status === 'live'
                  ? 'bg-red-600 text-white'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {match.status === 'live' && (
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" aria-hidden="true" />
              )}
              {match.status}
            </span>
          </div>
        </div>

        {/* Main Score Row */}
        {activeInnings && (
          <div
            aria-live="polite"
            className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-4 bg-slate-950/60"
          >
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Innings {activeInnings.inningsNumber} • {activeInnings.battingTeam}
              </div>
              <div className="flex items-baseline gap-2.5 mt-0.5">
                <span className="text-3xl sm:text-4xl font-extrabold font-mono score-nums text-white">
                  {activeInnings.runs}/{activeInnings.wickets}
                </span>
                <span className="text-sm font-mono score-nums text-slate-300">
                  ({activeInnings.overs} / {match.oversLimit} ov)
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs sm:text-sm">
              <div>
                <div className="text-[11px] uppercase text-slate-400">CRR</div>
                <div className="font-mono score-nums font-bold text-white">
                  {activeInnings.runRate.toFixed(2)}
                </div>
              </div>
              {activeInnings.targetRuns !== null && (
                <div>
                  <div className="text-[11px] uppercase text-slate-400">Target</div>
                  <div className="font-mono score-nums font-bold text-emerald-400">
                    {activeInnings.targetRuns}
                  </div>
                </div>
              )}
              {recentStrip.length > 0 && (
                <div className="hidden sm:block">
                  <div className="text-[11px] uppercase text-slate-400 mb-1">Recent</div>
                  <div className="flex items-center gap-1">
                    {recentStrip.map((b) => (
                      <span
                        key={b.id}
                        className={`inline-flex items-center justify-center min-w-[24px] h-6 px-1 rounded text-[11px] font-mono font-bold ${ballBadgeClass(b)}`}
                      >
                        {ballChipLabel(b)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Striker / Non-Striker / Bowler Strip */}
        {activeInnings && match.status === 'live' && (
          <div className="px-4 py-2 bg-slate-800/80 border-t border-slate-800 grid grid-cols-3 gap-2 text-xs">
            <div className="truncate">
              <span className="text-slate-400 mr-1">BAT*</span>
              <span className="font-semibold text-white">{activeInnings.strikerName ?? '—'}</span>
            </div>
            <div className="truncate">
              <span className="text-slate-400 mr-1">BAT</span>
              <span className="font-medium text-slate-200">
                {activeInnings.nonStrikerName ?? '—'}
              </span>
            </div>
            <div className="truncate text-right">
              <span className="text-slate-400 mr-1">BOWL</span>
              <span className="font-semibold text-white">{activeInnings.bowlerName ?? '—'}</span>
            </div>
          </div>
        )}

        {(match.resultText || match.statusNote || match.tossWinner || match.syncError) && (
          <div className="px-4 py-2 bg-slate-900 border-t border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="text-emerald-400 font-semibold">
              {match.resultText ?? match.statusNote ?? ''}
              {match.tossWinner && (
                <span className="text-slate-400 font-normal ml-2">
                  (Toss: {match.tossWinner} chose {match.tossChoice ?? 'play'})
                </span>
              )}
            </div>
            {match.syncError && (
              <span role="status" className="text-amber-300">
                Feed notice: {match.syncError}
              </span>
            )}
          </div>
        )}
      </section>

      {/* Mobile Tab Switcher */}
      <div
        className="lg:hidden flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-paper-200 bg-white rounded-t-md px-2 pt-2"
        role="tablist"
        aria-label="Match sections"
      >
        {(
          [
            ['commentary', 'Commentary'],
            ['scorecard', 'Scorecard'],
            ['predict', 'Predict'],
            ['chat', 'Chat'],
            ['ask', 'Ask'],
            ['summary', 'Summary'],
          ] as Array<[MobileTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mobileTab === key}
            onClick={() => {
              setMobileTab(key);
              if (key === 'commentary' || key === 'scorecard' || key === 'summary') {
                setMainTab(key);
              }
            }}
            className={`px-3 py-2 text-xs font-bold whitespace-nowrap border-b-2 -mb-px transition-colors ${
              mobileTab === key
                ? 'border-turf-500 text-turf-600'
                : 'border-transparent text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main 2-Column Match Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Commentary, Scorecard, Summary */}
        <div
          className={`lg:col-span-7 space-y-4 ${
            mobileTab === 'predict' || mobileTab === 'chat' || mobileTab === 'ask'
              ? 'hidden lg:block'
              : 'block'
          }`}
        >
          {/* Desktop Underlined Tabs */}
          <div className="hidden lg:flex items-center gap-6 border-b border-paper-200 bg-white px-4 pt-3 rounded-t-md">
            {(
              [
                ['commentary', 'Commentary'],
                ['scorecard', 'Scorecard'],
                ['summary', 'Match Summary'],
              ] as Array<[MainTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMainTab(key)}
                className={`pb-2.5 text-sm font-bold border-b-2 -mb-px transition-colors ${
                  mainTab === key
                    ? 'border-turf-500 text-turf-600'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mainTab === 'commentary' && (
            <section className="rounded-md bg-white border border-paper-200 divide-y divide-paper-100">
              <div className="px-4 py-3 border-b border-paper-200 flex items-center justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
                  Ball-by-Ball Commentary
                </h2>
                <span className="text-xs text-slate-500">
                  {match.source === 'SIMULATOR' ? 'Demo Feed' : 'Official Feed'}
                </span>
              </div>

              {match.recentBalls.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">
                  {match.source !== 'SIMULATOR' && !match.bbbAvailable
                    ? 'Detailed ball-by-ball commentary is unavailable for this fixture from the provider; live scores and scorecards are synchronized automatically.'
                    : 'No deliveries bowled yet.'}
                </p>
              ) : (
                match.recentBalls
                  .slice()
                  .reverse()
                  .map((ball) => {
                    const aiNote = aiCommentaryBySeq.get(ball.seq);
                    return (
                      <div key={ball.id} className="px-4 py-3 flex items-start gap-3 text-sm">
                        <span className="font-mono score-nums text-xs font-semibold text-slate-500 w-10 pt-0.5 shrink-0">
                          {ball.over}.{ball.ballInOver}
                        </span>
                        <span
                          className={`font-mono score-nums font-bold text-xs min-w-[28px] h-6 px-1.5 inline-flex items-center justify-center rounded shrink-0 ${ballBadgeClass(ball)}`}
                        >
                          {ballChipLabel(ball)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-500">
                            {ball.bowler} to {ball.batter}
                          </div>
                          <p className="text-slate-900 mt-0.5 leading-relaxed">
                            {ball.commentary ?? `${ball.totalRuns} run(s)`}
                          </p>
                          {aiNote && (
                            <p className="mt-1.5 text-xs text-slate-600 italic border-l-2 border-turf-500 pl-2.5">
                              {aiNote.text}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })
              )}
            </section>
          )}

          {mainTab === 'scorecard' && (
            <div className="space-y-4">
              {match.innings.map((inn) => (
                <section
                  key={inn.id}
                  className="rounded-md bg-white border border-paper-200 overflow-x-auto"
                >
                  <div className="px-4 py-3 bg-paper-50 border-b border-paper-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">
                      Innings {inn.inningsNumber}: {inn.battingTeam}
                    </h2>
                    <span className="font-mono score-nums text-sm font-bold text-turf-700">
                      {inn.runs}/{inn.wickets} ({inn.overs} ov)
                    </span>
                  </div>

                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="bg-paper-100 text-[11px] uppercase text-slate-600 border-b border-paper-200">
                      <tr>
                        <th className="py-2 px-4 font-semibold">Batter</th>
                        <th className="py-2 px-2 text-right font-semibold">R</th>
                        <th className="py-2 px-2 text-right font-semibold">B</th>
                        <th className="py-2 px-2 text-right font-semibold">4s</th>
                        <th className="py-2 px-2 text-right font-semibold">6s</th>
                        <th className="py-2 px-4 text-right font-semibold">SR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-paper-100">
                      {inn.battingCard.map((b) => (
                        <tr key={b.name} className="hover:bg-paper-100/50">
                          <td className="py-2 px-4">
                            <div className="font-semibold text-slate-900">{b.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {b.isOut ? (b.dismissalText ?? 'out') : 'not out'}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-mono score-nums font-bold text-slate-900">
                            {b.runs}
                          </td>
                          <td className="py-2 px-2 text-right font-mono score-nums text-slate-600">
                            {b.ballsFaced}
                          </td>
                          <td className="py-2 px-2 text-right font-mono score-nums text-slate-600">
                            {b.fours}
                          </td>
                          <td className="py-2 px-2 text-right font-mono score-nums text-slate-600">
                            {b.sixes}
                          </td>
                          <td className="py-2 px-4 text-right font-mono score-nums text-slate-600">
                            {b.strikeRate.toFixed(1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {inn.bowlingCard.length > 0 && (
                    <table className="w-full text-left text-xs sm:text-sm border-t border-paper-200">
                      <thead className="bg-paper-100 text-[11px] uppercase text-slate-600 border-b border-paper-200">
                        <tr>
                          <th className="py-2 px-4 font-semibold">Bowler</th>
                          <th className="py-2 px-2 text-right font-semibold">O</th>
                          <th className="py-2 px-2 text-right font-semibold">R</th>
                          <th className="py-2 px-2 text-right font-semibold">W</th>
                          <th className="py-2 px-4 text-right font-semibold">Econ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-paper-100">
                        {inn.bowlingCard.map((bw) => (
                          <tr key={bw.name} className="hover:bg-paper-100/50">
                            <td className="py-2 px-4 font-semibold text-slate-900">{bw.name}</td>
                            <td className="py-2 px-2 text-right font-mono score-nums text-slate-600">
                              {bw.overs}
                            </td>
                            <td className="py-2 px-2 text-right font-mono score-nums text-slate-600">
                              {bw.runsConceded}
                            </td>
                            <td className="py-2 px-2 text-right font-mono score-nums font-bold text-slate-900">
                              {bw.wicketsTaken}
                            </td>
                            <td className="py-2 px-4 text-right font-mono score-nums text-slate-600">
                              {bw.economy.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              ))}
            </div>
          )}

          {mainTab === 'summary' && <AiSummaryCard summaries={aiQuery.data?.summaries ?? []} />}
        </div>

        {/* Right Column: Predictions, Ask, Chat, Match Leaderboard */}
        <div className="lg:col-span-5 space-y-4">
          <div className={mobileTab === 'predict' ? 'block' : 'hidden lg:block'}>
            <PredictionPanel key={match.id} match={match} />
          </div>
          <div className={mobileTab === 'ask' ? 'block' : 'hidden lg:block'}>
            <AskMatchPanel key={match.id} matchId={match.id} />
          </div>
          <div className={mobileTab === 'chat' ? 'block' : 'hidden lg:block'}>
            <MatchChatPanel key={match.id} matchId={match.id} />
          </div>
          <div className={mobileTab === 'predict' ? 'block' : 'hidden lg:block'}>
            <MatchLeaderboardPanel key={match.id} matchId={match.id} />
          </div>
        </div>
      </div>
    </div>
  );
}
