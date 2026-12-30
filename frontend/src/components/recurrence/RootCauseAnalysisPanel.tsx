import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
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
      className="ext6-animate-in overflow-hidden rounded-2xl border border-violet-200/80 bg-white shadow-sm dark:border-violet-800/50 dark:bg-[#111C33]"
    >
      {/* Signature AI Command Header Bar */}
      <div className="border-b border-violet-200/70 bg-gradient-to-r from-violet-50/90 via-white to-[#F8F7F4] px-5 py-4 dark:border-violet-900/60 dark:from-violet-950/50 dark:via-[#111C33] dark:to-slate-900/80">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#6554D0] text-white shadow-xs dark:bg-violet-600">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[#0F172A] dark:text-white">
                  {copy.aiHeading}
                </h3>
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#6554D0] dark:border-violet-700/60 dark:bg-violet-950/60 dark:text-violet-200">
                  {copy.officerReviewBadge}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{copy.aiSubtitle}</p>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy || analyzeDisabled || !onAnalyze}
            onClick={() => onAnalyze?.(hotspotId)}
            className="inline-flex items-center gap-2 rounded-xl bg-[#6554D0] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#5141B8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6554D0] disabled:cursor-not-allowed disabled:opacity-55 dark:bg-violet-600 dark:hover:bg-violet-500"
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
      </div>

      <div className="space-y-4 p-5">
        {/* Idle State */}
        {analysisState === 'idle' && !analysis && (
          <div className="rounded-xl border border-dashed border-violet-300/80 bg-[#F8F7F4] p-4 dark:border-violet-800/60 dark:bg-slate-900/60">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-xs font-bold text-[#0F172A] dark:text-white">
                  {copy.aiIdleTitle}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300">{copy.aiIdleBody}</p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800">
                  {copy.aiPatternLabel}
                </span>
                <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800">
                  {copy.aiHypothesesLabel}
                </span>
                <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800">
                  {copy.aiInspectionLabel}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Loading State */}
        {isBusy && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-3 rounded-xl border border-violet-200 bg-violet-50/75 p-4 text-xs font-medium text-[#6554D0] dark:border-violet-800 dark:bg-violet-950/35 dark:text-violet-200"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>{copy.aiLoading}</span>
          </div>
        )}

        {/* Error State */}
        {analysisState === 'error' && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50/85 p-4 text-xs text-rose-900 dark:border-rose-400/35 dark:bg-rose-950/35 dark:text-rose-100"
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
            {/* Source, Model & Cache Strip */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-[#F8F7F4] px-3.5 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-900/60">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold ${
                  analysis.analysis_status === 'AI_GENERATED'
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-400/35 dark:bg-indigo-500/15 dark:text-indigo-200'
                    : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    analysis.analysis_status === 'AI_GENERATED' ? 'bg-indigo-600' : 'bg-amber-600'
                  }`}
                  aria-hidden="true"
                />
                {analysis.analysis_source === 'GEMINI_STRUCTURED'
                  ? copy.aiSourceGemini
                  : copy.aiSourceFallback}
              </span>
              {analysis.model_name && (
                <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {analysis.model_name}
                </span>
              )}
              {analysis.cache_hit && (
                <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  cached
                </span>
              )}
            </div>

            {analysis.analysis_status === 'DEGRADED_FALLBACK' && (
              <div
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs text-amber-950 dark:border-amber-400/35 dark:bg-amber-950/35 dark:text-amber-100"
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
                className="rounded-xl border border-rose-300/80 bg-rose-50/80 p-3.5 text-xs text-rose-900 dark:border-rose-400/35 dark:bg-rose-950/30 dark:text-rose-100"
              >
                <p className="inline-flex items-center gap-1.5 font-semibold">
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {copy.aiRejectedRefsLabel}:{' '}
                  <span className="font-mono">{analysis.rejected_fabricated_refs.join(', ')}</span>
                </p>
              </div>
            )}

            {/* 1. Prominent Observed Recurring Pattern */}
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#6554D0] bg-[#F8F7F4] p-4 space-y-1.5 dark:border-slate-800 dark:border-l-violet-400 dark:bg-slate-900/70">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#6554D0] dark:text-violet-300">
                {copy.aiPatternLabel}
              </p>
              <p className="text-sm leading-relaxed text-[#0F172A] dark:text-white">
                {analysis.observed_recurring_pattern}
              </p>
            </div>

            {/* 2. Possible Root Causes (Visual Hypothesis Cards) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-white">
                  {copy.aiHypothesesLabel}
                </p>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {analysis.possible_root_causes.length}
                </span>
              </div>

              {analysis.possible_root_causes.length === 0 ? (
                <p className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  No grounded root-cause hypotheses available for this entry.
                </p>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2">
                  {analysis.possible_root_causes.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs space-y-3 dark:border-slate-800 dark:bg-slate-900/70"
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[#0F172A] font-mono text-[11px] font-bold text-white dark:bg-slate-700">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="shrink-0 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200">
                            {copy.aiUnconfirmedBadge}
                          </span>
                        </div>
                        <p className="text-sm font-semibold leading-snug text-[#0F172A] dark:text-white">
                          {item.hypothesis}
                        </p>
                      </div>

                      <div className="space-y-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                          <span className="font-medium">Supporting refs:</span>
                          {item.supporting_grievance_refs.map((ref) => (
                            <span
                              key={ref}
                              className="rounded-md border border-violet-200 bg-white px-1.5 py-0.5 font-mono font-semibold text-[#6554D0] dark:border-violet-800 dark:bg-slate-900 dark:text-violet-300"
                            >
                              {ref}
                            </span>
                          ))}
                        </div>
                        <p className="text-[11px] italic text-amber-800 dark:text-amber-300">
                          {item.uncertainty_note}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 3. Recommended Preventive Field Inspection Panel */}
            <div className="rounded-xl border border-violet-300/80 bg-violet-50/55 p-4 space-y-2.5 dark:border-violet-800/70 dark:bg-violet-950/30">
              <div className="flex items-center gap-2">
                <ClipboardCheck
                  className="h-4 w-4 text-[#6554D0] dark:text-violet-300"
                  aria-hidden="true"
                />
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#6554D0] dark:text-violet-200">
                  {copy.aiInspectionLabel}
                </p>
              </div>
              <p className="text-sm font-medium leading-relaxed text-[#0F172A] dark:text-white">
                {analysis.recommended_preventive_inspection}
              </p>
              {analysis.relevant_department_ids.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-slate-700 dark:text-slate-300">
                  <Building2
                    className="h-3.5 w-3.5 text-[#6554D0] dark:text-violet-300"
                    aria-hidden="true"
                  />
                  <span className="font-medium">{copy.aiDeptsLabel}:</span>
                  {analysis.relevant_department_ids.map((dept) => (
                    <span
                      key={dept}
                      className="rounded-md border border-violet-200 bg-white px-2 py-0.5 font-mono font-semibold text-[#6554D0] dark:border-violet-800 dark:bg-slate-900 dark:text-violet-200"
                    >
                      {dept}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 4. Two-Column Uncertainty & Field Verification Checklist */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-amber-300/75 bg-amber-50/60 p-4 text-xs space-y-1.5 dark:border-amber-400/30 dark:bg-amber-950/25">
                <p className="inline-flex items-center gap-1.5 font-bold text-amber-950 dark:text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {copy.aiUncertaintyLabel}
                </p>
                <p className="leading-relaxed text-amber-900/90 dark:text-amber-100/85">
                  {analysis.uncertainty_explanation}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-4 text-xs space-y-2 dark:border-slate-800 dark:bg-slate-900/60">
                <p className="inline-flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
                  <CheckCircle2
                    className="h-3.5 w-3.5 text-[#6554D0] dark:text-violet-300"
                    aria-hidden="true"
                  />
                  {copy.aiVerificationLabel}
                </p>
                <ul className="space-y-2 text-slate-700 dark:text-slate-300">
                  {analysis.verification_items.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span
                        className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-[#6554D0]/70 bg-white dark:border-violet-400/70 dark:bg-slate-900"
                        aria-hidden="true"
                      />
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* Honest Officer Review Presentation (no fake approve/reject/dispatch persistence) */}
        <div className="rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/65">
          <p className="inline-flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
            <UserCheck className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
            {copy.officerReviewHeading}
          </p>
          <p className="mt-1 text-slate-600 dark:text-[#D8DCEB]/80">{copy.officerReviewBody}</p>
          <p className="mt-1 font-medium text-indigo-700 dark:text-indigo-300">
            {copy.noAutomatedActionNote}
          </p>
        </div>
      </div>
    </section>
  );
}
