import { useState } from 'react';
import { Lock, MoveHorizontal, PieChart, Table2 } from 'lucide-react';
import {
  localizeStatus,
  localizeStatusGroup,
  type AnalyticsCopy,
} from '../../i18n/analyticsCopy';
import type { StatusSummary } from '../../types/analytics';

interface AnalyticsStatusBreakdownProps {
  copy: AnalyticsCopy;
  statusSummary: StatusSummary;
  isSyntheticData?: boolean;
}

const GROUP_COLORS = {
  pending: '#4338CA',
  resolved: '#0F766E',
  other: '#64748B',
};

const EXACT_STATUS_DOT: Record<string, string> = {
  SUBMITTED: 'bg-indigo-500',
  TRIAGED: 'bg-indigo-400',
  ASSIGNED: 'bg-sky-600',
  IN_PROGRESS: 'bg-blue-600',
  WAITING_FOR_CITIZEN: 'bg-amber-600',
  HUMAN_REVIEW: 'bg-rose-600',
  RESOLVED: 'bg-teal-600',
  CLOSED: 'bg-teal-800',
  Submitted: 'bg-indigo-500',
  'In Progress': 'bg-blue-600',
  Resolved: 'bg-teal-600',
  Closed: 'bg-teal-800',
};

export function AnalyticsStatusBreakdown({
  copy,
  statusSummary,
  isSyntheticData = false,
}: AnalyticsStatusBreakdownProps) {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');

  const slices = statusSummary.suppressed
    ? []
    : [
        { key: 'pending', label: copy.kpis.pendingTitle, value: statusSummary.pending_count ?? 0, color: GROUP_COLORS.pending },
        { key: 'resolved', label: copy.kpis.resolvedTitle, value: statusSummary.resolved_count ?? 0, color: GROUP_COLORS.resolved },
        { key: 'other', label: copy.kpis.otherLabel, value: statusSummary.other_count ?? 0, color: GROUP_COLORS.other },
      ].filter((s) => s.value > 0);

  const totalNumeric = statusSummary.suppressed ? 0 : statusSummary.total_count ?? 0;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <section className="flex h-full flex-col rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700/60 dark:bg-[#111735]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight text-[#0B1026] dark:text-white">
            {copy.charts.statusTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
            {copy.charts.statusSubtitle}
          </p>
        </div>

        <div
          role="group"
          aria-label={copy.charts.statusModeAria}
          className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-[#0B1026]"
        >
          <button
            type="button"
            aria-pressed={viewMode === 'chart'}
            onClick={() => setViewMode('chart')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${
              viewMode === 'chart'
                ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <PieChart className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.charts.viewChart}</span>
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'table'}
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${
              viewMode === 'table'
                ? 'bg-white text-[#0B1026] shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.charts.viewTable}</span>
          </button>
        </div>
      </div>

      {statusSummary.suppressed ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center dark:border-slate-700">
          <Lock className="mb-2 h-5 w-5 text-slate-500 dark:text-slate-300" aria-hidden="true" />
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-100">
            {copy.kpis.suppressedLabel} ({statusSummary.display_total_count})
          </p>
          <p className="mt-1 max-w-xs text-[11px] text-slate-600 dark:text-slate-300">
            {copy.privacyPanel.narrowSuppressedBanner}
          </p>
        </div>
      ) : totalNumeric === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
          {copy.charts.noDataInSection}
        </p>
      ) : viewMode === 'chart' ? (
        <div className="flex flex-1 flex-col justify-between gap-4">
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:gap-5">
            <div className="relative h-36 w-36 shrink-0">
              <svg
                viewBox="0 0 116 116"
                className="h-full w-full -rotate-90"
                role="img"
                aria-label={`${copy.charts.statusTitle}: ${statusSummary.display_total_count}`}
              >
                <circle
                  cx="58"
                  cy="58"
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="14"
                  className="text-slate-100 dark:text-slate-800"
                />
                {slices.map((slice) => {
                  const len = (slice.value / totalNumeric) * circumference;
                  const dashOffset = -offset;
                  offset += len;
                  return (
                    <circle
                      key={slice.key}
                      cx="58"
                      cy="58"
                      r={radius}
                      fill="none"
                      stroke={slice.color}
                      strokeWidth="14"
                      strokeDasharray={`${len} ${circumference - len}`}
                      strokeDashoffset={dashOffset}
                    />
                  );
                })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono text-xl font-bold tabular-nums text-[#0B1026] dark:text-white">
                  {statusSummary.display_total_count}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-300">
                  {copy.tables.total}
                </span>
              </div>
            </div>

            <div className="w-full space-y-2.5 text-xs">
              {slices.map((slice) => {
                const pct =
                  slice.key === 'pending'
                    ? statusSummary.pending_pct
                    : slice.key === 'resolved'
                      ? statusSummary.resolved_pct
                      : statusSummary.other_pct;
                return (
                  <div key={slice.key} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: slice.color }}
                      />
                      {slice.label}
                    </span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums text-[#0B1026] dark:text-white">
                      {slice.value} ({pct !== null ? `${pct.toFixed(1)}%` : '—'})
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Exact status chips (display localized; canonical key preserved) */}
          <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="grid grid-cols-1 gap-1.5 text-[11px] sm:grid-cols-2">
              {statusSummary.exact_statuses.map((st) => (
                <div
                  key={st.status}
                  title={st.status}
                  className="flex items-start justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1.5 dark:bg-[#0D132B]"
                >
                  <span className="inline-flex min-w-0 items-start gap-1.5 font-medium leading-snug text-slate-700 dark:text-slate-200">
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                        EXACT_STATUS_DOT[st.status] ?? 'bg-slate-500'
                      }`}
                    />
                    <span className="break-words">{localizeStatus(copy, st.status)}</span>
                  </span>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-[#0B1026] dark:text-white">
                    {st.suppressed ? st.display_count : st.count}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div>
          <p className="mb-1.5 inline-flex items-center gap-1 text-[11px] text-slate-500 sm:hidden dark:text-slate-300">
            <MoveHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.tables.scrollHint}</span>
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[400px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-[0.06em] text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  <th className="whitespace-nowrap py-2 pr-3 font-semibold">{copy.tables.status}</th>
                  <th className="whitespace-nowrap py-2 px-2 font-semibold">{copy.tables.group}</th>
                  <th className="whitespace-nowrap py-2 px-2 text-right font-semibold">{copy.tables.count}</th>
                  <th className="whitespace-nowrap py-2 pl-2 text-right font-semibold">{copy.tables.share}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {statusSummary.exact_statuses.map((st) => (
                  <tr key={st.status}>
                    <td className="py-2 pr-3 font-medium text-[#0B1026] dark:text-slate-100">
                      <span className="block">{localizeStatus(copy, st.status)}</span>
                      {localizeStatus(copy, st.status) !== st.status ? (
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {st.status}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {localizeStatusGroup(copy, st.status_group)}
                    </td>
                    <td className="whitespace-nowrap py-2 px-2 text-right font-mono font-semibold text-[#0B1026] dark:text-white">
                      {st.suppressed ? st.display_count : st.count}
                    </td>
                    <td className="whitespace-nowrap py-2 pl-2 text-right font-mono text-slate-600 dark:text-slate-300">
                      {st.share_pct !== null ? `${st.share_pct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <p className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
        {isSyntheticData ? copy.charts.statusGroupingHistorical : copy.charts.statusGroupingLive}
      </p>
    </section>
  );
}
