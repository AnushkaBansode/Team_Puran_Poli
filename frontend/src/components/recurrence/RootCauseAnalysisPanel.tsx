import {
  AlertTriangle,
  Building2,
  CheckSquare,
  Info,
  Loader2,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type {
  HotspotRootCauseAnalysisOut,
  RecurrenceAnalysisState,
} from '../../types/recurrence';
import type { RecurrenceCopy } from './recurrenceCopy';

interface RootCauseAnalysisPanelProps {
  hotspotId: string;
  analysis: HotspotRootCauseAnalysisOut | null;
  analysisState: RecurrenceAnalysisState;
  analysisError?: string | null;
  onAnalyze?: (hotspotId: string) => void;
  analyzeDisabled?: boolean;
  copy: RecurrenceCopy;
}

export function RootCauseAnalysisPanel({
  hotspotId,
  analysis,
  analysisState,
  analysisError,
  onAnalyze,
  analyzeDisabled = false,
  copy,
}: RootCauseAnalysisPanelProps) {
  const isBusy = analysisState === 'loading';

  return (
    <section
      aria-label={copy.aiHeading}
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 dark:border-slate-800 dark:bg-[#111C33]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="inline-flex items-center gap-2 text-base font-bold text-[#0F172A] dark:text-white">
            <Sparkles className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
            {copy.aiHeading}
          </h3>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{copy.aiSubtitle}</p>
        </div>

        <button
          type="button"
          disabled={isBusy || analyzeDisabled || !onAnalyze}
          onClick={() => onAnalyze?.(hotspotId)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0D5F59] disabled:cursor-not-allowed disabled:opacity-55 dark:bg-teal-600 dark:hover:bg-teal-500"
        >
          {isBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>
            {isBusy
              ? copy.aiLoading
              : analysis
                ? copy.aiReanalyzeBtn
                : copy.aiAnalyzeBtn}
          </span>
        </button>
      </div>

      {/* Idle State */}
      {analysisState === 'idle' && !analysis && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-[#F8F7F4] p-4 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300">
          <p className="font-semibold text-[#0F172A] dark:text-white">{copy.aiIdleTitle}</p>
          <p className="mt-1">{copy.aiIdleBody}</p>
        </div>
      )}

      {/* Loading State */}
      {isBusy && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-xl border border-teal-200 bg-teal-50/70 p-4 text-xs text-[#0F766E] dark:border-teal-800 dark:bg-teal-950/35 dark:text-teal-200"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>{copy.aiLoading}</span>
        </div>
      )}

      {/* Error State */}
      {analysisState === 'error' && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50/80 p-4 text-xs text-rose-900 dark:border-rose-400/35 dark:bg-rose-950/35 dark:text-rose-100"
        >
          <p className="inline-flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {copy.aiErrorTitle}
          </p>
          {analysisError && <p className="mt-1 opacity-90">{analysisError}</p>}
        </div>
      )}

      {/* Structured Result (Success OR Degraded Fallback) */}
      {analysis && !isBusy && (
        <div className="space-y-4">
          {/* Source & Degraded Notice */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                analysis.analysis_status === 'AI_GENERATED'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-200'
                  : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200'
              }`}
            >
              {analysis.analysis_source === 'GEMINI_STRUCTURED'
                ? copy.aiSourceGemini
                : copy.aiSourceFallback}
            </span>
            {analysis.model_name && (
              <span className="font-mono text-slate-500 dark:text-[#D8DCEB]/70">
                {analysis.model_name}
              </span>
            )}
            {analysis.cache_hit && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                cached
              </span>
            )}
            <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 font-semibold text-[#0F766E] dark:border-teal-700/60 dark:bg-teal-950/40 dark:text-teal-200">
              {copy.officerReviewBadge}
            </span>
          </div>

          {analysis.analysis_status === 'DEGRADED_FALLBACK' && (
            <div
              role="status"
              className="rounded-xl border border-amber-300 bg-amber-50/85 p-3 text-xs text-amber-950 dark:border-amber-400/35 dark:bg-amber-950/35 dark:text-amber-100"
            >
              <p className="inline-flex items-center gap-1.5 font-bold">
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                {copy.aiDegradedTitle}
              </p>
              {analysis.degraded_reason && (
                <p className="mt-1 font-mono text-[11px] opacity-85">
                  Reason: {analysis.degraded_reason}
                </p>
              )}
            </div>
          )}

          {analysis.rejected_fabricated_refs.length > 0 && (
            <div
              role="note"
              className="rounded-xl border border-rose-300/80 bg-rose-50/75 p-3 text-xs text-rose-900 dark:border-rose-400/35 dark:bg-rose-950/30 dark:text-rose-100"
            >
              <p className="inline-flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                {copy.aiRejectedRefsLabel}:{' '}
                <span className="font-mono">{analysis.rejected_fabricated_refs.join(', ')}</span>
              </p>
            </div>
          )}

          {/* Observed Pattern */}
          <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs space-y-1 dark:border-slate-800 dark:bg-slate-900/60">
            <p className="font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-400">
              {copy.aiPatternLabel}
            </p>
            <p className="text-[#0F172A] dark:text-white">
              {analysis.observed_recurring_pattern}
            </p>
          </div>

          {/* Possible Root Causes */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-[#0F172A] dark:text-white">
              {copy.aiHypothesesLabel}
            </p>
            {analysis.possible_root_causes.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No grounded root-cause hypotheses available for this entry.
              </p>
            ) : (
              <ul className="space-y-2">
                {analysis.possible_root_causes.map((item, idx) => (
                  <li
                    key={idx}
                    className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-900/70"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-medium text-[#0F172A] dark:text-white">
                        {item.hypothesis}
                      </p>
                      <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                        {copy.aiUnconfirmedBadge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Supporting refs:{' '}
                      <span className="font-mono font-semibold text-[#0F766E] dark:text-teal-300">
                        {item.supporting_grievance_refs.join(', ')}
                      </span>
                    </p>
                    <p className="text-[11px] italic text-amber-800 dark:text-amber-300">
                      {item.uncertainty_note}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Recommended Preventive Inspection */}
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-xs space-y-2 dark:border-teal-800/60 dark:bg-teal-950/30">
            <p className="font-bold uppercase tracking-wider text-[10px] text-[#0F766E] dark:text-teal-200">
              {copy.aiInspectionLabel}
            </p>
            <p className="text-sm font-medium text-[#0F172A] dark:text-white">
              {analysis.recommended_preventive_inspection}
            </p>
            {analysis.relevant_department_ids.length > 0 && (
              <p className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                <Building2 className="h-3.5 w-3.5 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
                <span>{copy.aiDeptsLabel}:</span>
                {analysis.relevant_department_ids.map((dept) => (
                  <span
                    key={dept}
                    className="rounded border border-teal-200 bg-white px-1.5 py-0.5 font-mono font-semibold text-[#0F766E] dark:border-teal-800 dark:bg-slate-900 dark:text-teal-200"
                  >
                    {dept}
                  </span>
                ))}
              </p>
            )}
          </div>

          {/* Uncertainty & Verification Items */}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-amber-300/70 bg-amber-50/60 p-3.5 text-xs space-y-1 dark:border-amber-400/30 dark:bg-amber-950/25">
              <p className="font-bold text-amber-950 dark:text-amber-200">
                {copy.aiUncertaintyLabel}
              </p>
              <p className="text-amber-900/90 dark:text-amber-100/85">
                {analysis.uncertainty_explanation}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-900/60">
              <p className="inline-flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
                <CheckSquare className="h-3.5 w-3.5 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
                {copy.aiVerificationLabel}
              </p>
              <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
                {analysis.verification_items.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Honest Officer Review Presentation (no fake approve/reject/dispatch persistence!) */}
      <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/65">
        <p className="inline-flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
          <UserCheck className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
          {copy.officerReviewHeading}
        </p>
        <p className="mt-1 text-slate-600 dark:text-[#D8DCEB]/80">{copy.officerReviewBody}</p>
        <p className="mt-1 font-medium text-emerald-700 dark:text-emerald-300">
          {copy.noAutomatedActionNote}
        </p>
      </div>
    </section>
  );
}
