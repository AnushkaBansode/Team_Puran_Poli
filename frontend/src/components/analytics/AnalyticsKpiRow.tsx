import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  Clock,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import type { AnalyticsCopy } from '../../i18n/analyticsCopy';
import type { SlaPerformanceSummary, StatusSummary } from '../../types/analytics';

interface AnalyticsKpiRowProps {
  copy: AnalyticsCopy;
  statusSummary: StatusSummary;
  sla: SlaPerformanceSummary;
  isSyntheticData: boolean;
  totalSubOverride?: string;
}

function fmtCount(val: number | null, fallback: string): string {
  return val === null ? fallback : val.toLocaleString('en-IN');
}

export function AnalyticsKpiRow({
  copy,
  statusSummary,
  sla,
  isSyntheticData,
  totalSubOverride,
}: AnalyticsKpiRowProps) {
  const showOther =
    statusSummary.suppressed ||
    (statusSummary.other_count !== null && statusSummary.other_count > 0);

  const overdueDisplay = isSyntheticData
    ? sla.suppressed
      ? copy.kpis.suppressedLabel
      : fmtCount(sla.confirmed_overdue_resolved_count, copy.kpis.notAvailable)
    : sla.suppressed
      ? copy.kpis.suppressedLabel
      : fmtCount(sla.confirmed_overdue_open_count, copy.kpis.notAvailable);

  const atRiskDisplay = !sla.predicted_at_risk_available
    ? copy.kpis.notAvailable
    : sla.suppressed
      ? copy.kpis.suppressedLabel
      : fmtCount(sla.predicted_at_risk_open_non_overdue_count, copy.kpis.notAvailable);

  return (
    <section
      aria-label={copy.kpis.regionLabel}
      className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 sm:gap-3.5 xl:grid-cols-12"
    >
      {/* Total Grievances — Anchor KPI (full width on mobile for clear hierarchy) */}
      <article className="min-[360px]:col-span-2 xl:col-span-3 rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-xs transition-colors hover:border-indigo-300 sm:p-5 dark:border-slate-700/60 dark:bg-[#111735] dark:hover:border-indigo-500/50">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-600 dark:text-slate-300">
              {copy.kpis.totalTitle}
            </p>
            <p className="mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#0B1026] sm:mt-2 sm:text-3xl dark:text-white">
              {statusSummary.display_total_count}
            </p>
          </div>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#171B3D]/8 text-[#171B3D] sm:h-10 sm:w-10 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Layers className="h-4.5 w-4.5 sm:h-5 sm:w-5" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 sm:mt-3 dark:text-slate-300">
          <span>{totalSubOverride ?? copy.kpis.totalSub}</span>
          {showOther ? (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {copy.kpis.otherLabel}:{' '}
              {statusSummary.suppressed ? '<5' : fmtCount(statusSummary.other_count, '0')}
            </span>
          ) : null}
        </div>
      </article>

      {/* Pending Cases — Compact 2-column pair on >=360px mobile */}
      <article className="xl:col-span-2 rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-xs transition-colors hover:border-slate-300 sm:p-5 dark:border-slate-700/60 dark:bg-[#111735]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-600 dark:text-slate-300">
              {copy.kpis.pendingTitle}
            </p>
            <p
              className={`mt-1.5 font-mono font-bold tracking-tight tabular-nums text-indigo-900 sm:mt-2 dark:text-indigo-200 ${
                statusSummary.suppressed ? 'text-sm sm:text-base' : 'text-xl sm:text-2xl'
              }`}
            >
              {statusSummary.suppressed
                ? copy.kpis.suppressedLabel
                : fmtCount(statusSummary.pending_count, copy.kpis.notAvailable)}
            </p>
          </div>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 sm:h-9 sm:w-9 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Clock className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
          </span>
        </div>
        <p className="mt-2 text-[11px] leading-snug tabular-nums text-slate-600 sm:mt-3 sm:text-xs dark:text-slate-300">
          {statusSummary.pending_pct !== null ? `${statusSummary.pending_pct.toFixed(1)}% · ` : ''}
          {copy.kpis.pendingSub}
        </p>
      </article>

      {/* Resolved Cases — Compact 2-column pair on >=360px mobile */}
      <article className="xl:col-span-2 rounded-xl border border-slate-200/90 bg-white p-3.5 shadow-xs transition-colors hover:border-teal-300 sm:p-5 dark:border-slate-700/60 dark:bg-[#111735] dark:hover:border-teal-500/40">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-600 dark:text-slate-300">
              {copy.kpis.resolvedTitle}
            </p>
            <p
              className={`mt-1.5 font-mono font-bold tracking-tight tabular-nums text-teal-800 sm:mt-2 dark:text-teal-300 ${
                statusSummary.suppressed ? 'text-sm sm:text-base' : 'text-xl sm:text-2xl'
              }`}
            >
              {statusSummary.suppressed
                ? copy.kpis.suppressedLabel
                : fmtCount(statusSummary.resolved_count, copy.kpis.notAvailable)}
            </p>
          </div>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700 sm:h-9 sm:w-9 dark:bg-teal-500/15 dark:text-teal-300">
            <CheckCircle2 className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
          </span>
        </div>
        <p className="mt-2 text-[11px] leading-snug tabular-nums text-slate-600 sm:mt-3 sm:text-xs dark:text-slate-300">
          {statusSummary.resolved_pct !== null ? `${statusSummary.resolved_pct.toFixed(1)}% · ` : ''}
          {copy.kpis.resolvedSub}
        </p>
      </article>

      {/* Dataset-specific SLA Outcome: Live "Confirmed Overdue" vs Historical "Resolved Past SLA" */}
      <article className="min-[360px]:col-span-2 xl:col-span-3 rounded-xl border border-slate-200/90 border-l-4 border-l-rose-700 bg-white p-3.5 shadow-xs sm:p-5 dark:border-slate-700/60 dark:border-l-rose-400 dark:bg-[#111735]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-rose-800 dark:text-rose-300">
              {isSyntheticData ? copy.kpis.overdueTitleHistorical : copy.kpis.overdueTitle}
            </p>
            <p
              className={`mt-1.5 font-mono font-bold tracking-tight tabular-nums text-rose-900 sm:mt-2 dark:text-rose-200 ${
                sla.suppressed ? 'text-base' : 'text-2xl'
              }`}
            >
              {overdueDisplay}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-800 ring-1 ring-inset ring-rose-700/15 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/25">
            <AlertOctagon className="h-3 w-3" aria-hidden="true" />
            {isSyntheticData ? copy.kpis.overdueBadgeHistorical : copy.kpis.overdueBadge}
          </span>
        </div>
        <p className="mt-2 text-xs leading-snug text-slate-600 sm:mt-3 dark:text-slate-300">
          {sla.suppressed
            ? copy.kpis.suppressedLabel
            : isSyntheticData
              ? `${copy.kpis.overdueSubHistorical} · ${fmtCount(sla.resolved_within_sla_count, '—')} ${copy.kpis.overdueWithinSlaShort}`
              : `${copy.kpis.overdueSubOpen} · ${fmtCount(sla.confirmed_overdue_resolved_count, '—')} ${copy.kpis.overdueSubResolved}`}
        </p>
      </article>

      {/* Predicted At-Risk — Strictly separate advisory ML metric (full width on mobile) */}
      <article className="min-[360px]:col-span-2 xl:col-span-2 rounded-xl border border-dashed border-amber-500/60 bg-amber-50/35 p-3.5 shadow-xs sm:p-5 dark:border-amber-400/45 dark:bg-amber-950/15">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-amber-900 dark:text-amber-300">
              {copy.kpis.atRiskTitle}
            </p>
            <p
              className={`mt-1.5 font-mono font-bold tracking-tight tabular-nums text-amber-950 sm:mt-2 dark:text-amber-200 ${
                sla.suppressed || !sla.predicted_at_risk_available ? 'text-base' : 'text-2xl'
              }`}
            >
              {atRiskDisplay}
            </p>
          </div>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100/80 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
            {sla.predicted_at_risk_available ? (
              <Activity className="h-4.5 w-4.5" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-4.5 w-4.5" aria-hidden="true" />
            )}
          </span>
        </div>
        <p className="mt-2 inline-flex rounded bg-amber-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
          {sla.predicted_at_risk_available ? copy.kpis.atRiskBadge : copy.kpis.atRiskUnavailable}
        </p>
      </article>
    </section>
  );
}
