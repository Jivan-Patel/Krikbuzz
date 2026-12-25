import type { AiSummaryDto } from '@krikbuzz/shared';

interface AiSummaryCardProps {
  summaries: AiSummaryDto[];
}

export function AiSummaryCard({ summaries }: AiSummaryCardProps) {
  if (summaries.length === 0) {
    return (
      <section className="rounded-md bg-white border border-paper-200 p-6 text-sm text-slate-500">
        Match and innings summaries will appear here once an innings concludes.
      </section>
    );
  }

  return (
    <section className="rounded-md bg-white border border-paper-200 overflow-hidden">
      <div className="px-4 py-2.5 bg-paper-50 border-b border-paper-200 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-800">
          Match Summary
        </h2>
        <span className="text-[11px] font-medium text-slate-500">Automated Recap</span>
      </div>

      <div className="p-4 divide-y divide-paper-100 space-y-4">
        {summaries.map((s) => (
          <div key={s.id} className="pt-3 first:pt-0 space-y-2 text-sm">
            <div className="text-xs font-bold uppercase tracking-wider text-turf-700">
              {s.summaryType === 'match'
                ? 'Full Match Summary'
                : `Innings ${s.inningsNumber ?? ''} Summary`}
            </div>
            <p className="text-slate-800 leading-relaxed">{s.summary}</p>
            {s.highlights.length > 0 && (
              <ul className="list-disc list-inside space-y-1 text-xs text-slate-700 pl-1">
                {s.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
