import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Handshake,
  History,
  Repeat,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { ActorType } from '../../types/grievance';
import type { CivicPromise, GrievancePromisesListResponse } from '../../types/promise';
import { promiseService } from '../../services/promiseService';
import { PromiseActionModal, type PromiseActionMode } from './PromiseActionModal';
import { getPromiseCopy } from './promiseCopy';
import { PromiseExtractionModal } from './PromiseExtractionModal';
import { PromiseStatusBadge } from './PromiseStatusBadge';

interface PromiseListPanelProps {
  grievanceId: string;
  grievanceRef: string;
  mode: 'citizen' | 'officer';
  authRole?: ActorType;
}

export function PromiseListPanel({
  grievanceId,
  grievanceRef,
  mode,
  authRole,
}: PromiseListPanelProps) {
  const { language } = useLanguage();
  const copy = getPromiseCopy(language);
  const resolvedRole: ActorType = authRole ?? (mode === 'citizen' ? 'CITIZEN' : 'OFFICER');
  const canManage = mode === 'officer' && (resolvedRole === 'OFFICER' || resolvedRole === 'SUPERVISOR');
  const canCancel = mode === 'officer' && resolvedRole === 'SUPERVISOR';

  const [data, setData] = useState<GrievancePromisesListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [extractOpen, setExtractOpen] = useState(false);
  const [actionTarget, setActionTarget] = useState<{
    mode: PromiseActionMode;
    promise: CivicPromise;
  } | null>(null);

  const loadPromises = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await promiseService.listGrievancePromises(grievanceRef, resolvedRole);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [grievanceRef, resolvedRole, copy.loadError]);

  useEffect(() => {
    void loadPromises();
  }, [loadPromises]);

  const promises = data?.promises ?? [];
  const counts = {
    total: promises.length,
    pending: promises.filter((p) => p.display_status === 'PENDING').length,
    approaching: promises.filter((p) => p.display_status === 'APPROACHING_DEADLINE').length,
    overdue: promises.filter((p) => p.display_status === 'OVERDUE').length,
    fulfilled: promises.filter((p) => p.display_status === 'FULFILLED').length,
  };

  return (
    <section
      aria-label={copy.title}
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Handshake className="h-4 w-4 text-[#0F766E] dark:text-teal-300" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">{copy.title}</h2>
            {data?.grievance_due_at && (
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  data.grievance_within_sla
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-700/40 dark:bg-emerald-950/40 dark:text-emerald-200'
                    : 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {copy.grievanceSlaComparison}:{' '}
                {data.grievance_within_sla ? copy.withinSla : copy.outsideSla}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {mode === 'citizen' ? copy.citizenSubtitle : copy.subtitle}
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => {
              setToast(null);
              setExtractOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F766E] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0D5F59]"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.extractBtn}</span>
          </button>
        )}
      </div>

      {toast && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900 dark:border-emerald-700/40 dark:bg-emerald-950/45 dark:text-emerald-200"
        >
          {toast}
        </div>
      )}

      {loading ? (
        <div className="space-y-2 py-2" aria-busy="true">
          <div className="h-12 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-600/40 dark:bg-rose-950/45 dark:text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadPromises()}
            className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
          >
            {copy.retryBtn}
          </button>
        </div>
      ) : promises.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-[#F8F7F4]/60 px-4 py-6 text-center dark:border-slate-700 dark:bg-slate-900/40">
          <p className="text-xs font-semibold text-[#0F172A] dark:text-white">{copy.emptyTitle}</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {mode === 'citizen' ? copy.emptyCitizenBody : copy.emptyOfficerBody}
          </p>
        </div>
      ) : (
        <>
          {/* Compact Count Summary */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              { label: copy.totalLabel, value: counts.total, tone: 'text-[#0F172A] dark:text-white' },
              { label: copy.pendingLabel, value: counts.pending, tone: 'text-slate-700 dark:text-slate-200' },
              { label: copy.approachingLabel, value: counts.approaching, tone: 'text-amber-700 dark:text-amber-300' },
              { label: copy.overdueLabel, value: counts.overdue, tone: 'text-rose-700 dark:text-rose-300' },
              { label: copy.fulfilledLabel, value: counts.fulfilled, tone: 'text-emerald-700 dark:text-emerald-300' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-lg border border-slate-200 bg-[#F8F7F4] px-3 py-2 text-center dark:border-slate-800 dark:bg-slate-900"
              >
                <p className={`text-base font-bold ${stat.tone}`}>{stat.value}</p>
                <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  {stat.label}
                </p>
              </div>
            ))}
          </div>

          {/* Individual Commitments List */}
          <div className="space-y-3">
            {promises.map((p) => {
              const isExpanded = expandedId === p.promise_id;
              const isRevised = p.revision_count > 0;
              const hrs = p.indicators.hours_remaining;

              return (
                <article
                  key={p.promise_id}
                  className="rounded-xl border border-slate-200 bg-[#F8F7F4]/70 p-4 text-xs dark:border-slate-800 dark:bg-slate-900/70"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <PromiseStatusBadge status={p.display_status} copy={copy} />
                        {isRevised && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 dark:border-indigo-700/40 dark:bg-indigo-950/50 dark:text-indigo-200">
                            <Repeat className="h-3 w-3" aria-hidden="true" />
                            {copy.revisedLabel} ×{p.revision_count}
                          </span>
                        )}
                        {hrs !== null && hrs !== undefined && p.status === 'PENDING' && (
                          <span
                            className={`text-[11px] font-semibold ${
                              hrs < 0
                                ? 'text-rose-700 dark:text-rose-300'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {hrs < 0
                              ? `${Math.abs(hrs).toFixed(1)}${copy.hoursOverdue}`
                              : `${hrs.toFixed(1)}${copy.hoursRemaining}`}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                        {p.action_text}
                      </h3>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        {copy.authorityLabel}:{' '}
                        <span className="font-semibold text-[#0F172A] dark:text-slate-200">
                          {p.responsible_authority}
                        </span>
                      </p>
                    </div>

                    {/* Deadlines Comparison */}
                    <div className="grid gap-1 text-[11px] sm:text-right">
                      <p>
                        <span className="text-slate-500 dark:text-slate-400">
                          {copy.originalDeadline}:{' '}
                        </span>
                        <span className="font-semibold text-[#0F172A] dark:text-white">
                          {new Date(p.original_due_at).toLocaleString()}
                        </span>
                      </p>
                      {isRevised && (
                        <p>
                          <span className="text-slate-500 dark:text-slate-400">
                            {copy.currentDeadline}:{' '}
                          </span>
                          <span className="font-semibold text-[#0F766E] dark:text-teal-300">
                            {new Date(p.due_at).toLocaleString()}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Three Explainable Accountability Indicators */}
                  {(p.indicators.overdue_within_grievance_sla ||
                    p.indicators.original_missed_despite_revision ||
                    p.indicators.repeated_revisions) && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {p.indicators.overdue_within_grievance_sla && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-900 dark:border-rose-600/40 dark:bg-rose-950/50 dark:text-rose-200">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          {copy.overdueWithinSlaBadge}
                        </span>
                      )}
                      {p.indicators.original_missed_despite_revision && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900 dark:border-amber-600/40 dark:bg-amber-950/50 dark:text-amber-200">
                          <CalendarClock className="h-3 w-3" aria-hidden="true" />
                          {copy.originalMissedBadge}
                        </span>
                      )}
                      {p.indicators.repeated_revisions && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2 py-1 text-[10px] font-bold text-indigo-900 dark:border-indigo-600/40 dark:bg-indigo-950/50 dark:text-indigo-200">
                          <Repeat className="h-3 w-3" aria-hidden="true" />
                          {copy.repeatedRevisionBadge} (≥{p.indicators.repeated_revision_threshold})
                        </span>
                      )}
                    </div>
                  )}

                  {/* Fulfilment / Cancellation details */}
                  {p.status === 'FULFILLED' && p.completion_note && (
                    <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-950 dark:border-emerald-700/40 dark:bg-emerald-950/35 dark:text-emerald-200">
                      <p className="font-semibold">
                        <CheckCircle2 className="mr-1 inline h-3 w-3" aria-hidden="true" />
                        {copy.completionNoteLabel}: {p.completion_note}
                      </p>
                      {p.evidence_reference && (
                        <p className="mt-0.5 text-[10px]">
                          {copy.evidenceRefLabel}:{' '}
                          <span className="font-mono font-semibold">{p.evidence_reference}</span> ·{' '}
                          {copy.evidenceDisclaimer}
                        </p>
                      )}
                    </div>
                  )}

                  {p.status === 'CANCELLED' && p.cancellation_reason && (
                    <div className="mt-2.5 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
                      <XCircle className="mr-1 inline h-3 w-3" aria-hidden="true" />
                      <strong>{copy.cancellationReasonLabel}:</strong> {p.cancellation_reason}
                    </div>
                  )}

                  {/* Actions & History Toggle */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : p.promise_id)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F766E] hover:underline dark:text-teal-300"
                    >
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {isExpanded ? copy.hideHistory : copy.viewHistory} ({p.events.length})
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {canManage && p.status === 'PENDING' && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActionTarget({ mode: 'revise', promise: p })}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] hover:border-teal-600 hover:text-[#0F766E] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {copy.reviseDeadlineBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActionTarget({ mode: 'fulfill', promise: p })}
                          className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-700/40 dark:bg-emerald-950/45 dark:text-emerald-200"
                        >
                          {copy.markFulfilledBtn}
                        </button>
                        {canCancel && (
                          <button
                            type="button"
                            onClick={() => setActionTarget({ mode: 'cancel', promise: p })}
                            className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-900 hover:bg-rose-100 dark:border-rose-700/40 dark:bg-rose-950/45 dark:text-rose-200"
                          >
                            {copy.cancelPromiseBtn}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Append-Only Accountability History */}
                  {isExpanded && (
                    <div className="mt-2.5 space-y-1.5 border-l-2 border-teal-600/40 pl-3">
                      {p.events.length === 0 ? (
                        <p className="text-[11px] text-slate-500">{copy.noHistory}</p>
                      ) : (
                        p.events.map((ev) => (
                          <div
                            key={ev.event_id}
                            className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-950"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A] dark:text-white">
                                {copy.eventLabels[ev.event_type] ?? ev.event_type}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                {new Date(ev.created_at).toLocaleString()}
                              </span>
                            </div>
                            <p className="mt-0.5 text-slate-600 dark:text-slate-300">{ev.reason}</p>
                            {ev.previous_due_at && ev.new_due_at && ev.previous_due_at !== ev.new_due_at && (
                              <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                {new Date(ev.previous_due_at).toLocaleString()} →{' '}
                                {new Date(ev.new_due_at).toLocaleString()}
                              </p>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{copy.independentNotice}</p>
        </>
      )}

      {extractOpen && (
        <PromiseExtractionModal
          grievanceId={grievanceId}
          grievanceRef={grievanceRef}
          language={language}
          authRole={resolvedRole}
          copy={copy}
          onClose={() => setExtractOpen(false)}
          onConfirmed={(msg) => {
            setExtractOpen(false);
            setToast(msg);
            void loadPromises();
          }}
        />
      )}

      {actionTarget && (
        <PromiseActionModal
          mode={actionTarget.mode}
          promise={actionTarget.promise}
          authRole={resolvedRole}
          copy={copy}
          onClose={() => setActionTarget(null)}
          onSuccess={(msg) => {
            setActionTarget(null);
            setToast(msg);
            void loadPromises();
          }}
        />
      )}
    </section>
  );
}
