import { useEffect, useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  MapPin,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { PublicIncidentProgress } from '../../types/civicAlert';
import type { CivicAlertCopy } from './civicAlertCopy';

export interface CivicAlertProgressProps {
  open: boolean;
  progress: PublicIncidentProgress | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry?: () => void;
  copy: CivicAlertCopy;
}

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function CivicAlertProgress({
  open,
  progress,
  loading,
  error,
  onClose,
  onRetry,
  copy,
}: CivicAlertProgressProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="civic-alert-progress-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1026]/65 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="midnights-card relative max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-indigo-200 bg-white p-5 shadow-2xl sm:p-6 dark:border-violet-400/35 dark:bg-[#101432]">
        <div className="flex items-start justify-between gap-3 border-b border-indigo-100 pb-3 dark:border-violet-400/20">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              {copy.progressTitle}
            </p>
            <h2
              id="civic-alert-progress-title"
              className="mt-1 text-lg font-bold text-[#0B1026] dark:text-[#F5F3FF]"
            >
              {progress?.public_title ?? copy.sectionHeading}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={copy.progressCloseBtn}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-indigo-200 text-slate-600 transition hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 dark:border-violet-400/30 dark:text-[#D8DCEB] dark:hover:bg-violet-500/20"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {loading ? (
            <div className="flex items-center gap-2.5 py-6 text-sm text-slate-600 dark:text-[#D8DCEB]" role="status">
              <Clock className="h-4 w-4 animate-spin text-indigo-600 dark:text-violet-300" aria-hidden="true" />
              <span>{copy.progressLoading}</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-400/40 dark:bg-rose-500/15 dark:text-rose-100" role="alert">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="space-y-2">
                  <p className="font-semibold">{copy.progressError}</p>
                  <p className="text-xs opacity-90">{error}</p>
                  {onRetry && (
                    <button
                      type="button"
                      onClick={onRetry}
                      className="rounded-lg border border-rose-400 bg-white px-3 py-1 text-xs font-semibold text-rose-900 hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-100"
                    >
                      {copy.retryBtn}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : progress ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-900 dark:border-violet-400/30 dark:bg-violet-500/15 dark:text-violet-100">
                  <Info className="h-3.5 w-3.5" aria-hidden="true" />
                  {copy.statusLabels[progress.public_progress_status]}
                </span>
                <span className="inline-flex items-center gap-1 text-slate-600 dark:text-[#D8DCEB]/85">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  {progress.broad_location_locality}, {progress.broad_location_taluka}
                </span>
                <span className="inline-flex items-center gap-1 text-slate-600 dark:text-[#D8DCEB]/85">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {progress.affected_citizen_count} {copy.affectedCountSuffix}
                </span>
              </div>

              <p className="text-sm leading-relaxed text-slate-700 dark:text-[#D8DCEB]/95">
                {progress.public_summary}
              </p>

              <p className="text-xs font-medium text-slate-600 dark:text-[#D8DCEB]/80">
                {copy.departmentPrefix}:{' '}
                <span className="font-semibold text-[#0B1026] dark:text-[#F5F3FF]">
                  {progress.department_name}
                </span>
              </p>

              {progress.resolution_public_note && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-950 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-100">
                  <p className="font-bold">{copy.resolutionNoteLabel}</p>
                  <p className="mt-1">{progress.resolution_public_note}</p>
                </div>
              )}

              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#D8DCEB]/70">
                  {copy.progressTitle}
                </h3>
                {progress.verified_updates.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-indigo-200 px-3.5 py-3 text-xs text-slate-600 dark:border-violet-400/25 dark:text-[#D8DCEB]/75">
                    {copy.progressEmptyUpdates}
                  </p>
                ) : (
                  <ol className="space-y-2.5 border-l-2 border-indigo-200 pl-4 dark:border-violet-400/30">
                    {progress.verified_updates.map((upd) => (
                      <li key={upd.update_id} className="space-y-0.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[#0B1026] dark:text-[#F5F3FF]">
                            {copy.statusLabels[upd.public_progress_status]}
                          </span>
                          {formatDateTime(upd.created_at) && (
                            <span className="text-[11px] text-slate-500 dark:text-[#D8DCEB]/65">
                              {formatDateTime(upd.created_at)}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-700 dark:text-[#D8DCEB]/90">{upd.public_message}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600 dark:border-violet-400/20 dark:bg-[#0B1026]/65 dark:text-[#D8DCEB]/80">
                {progress.physical_repair_verified ? (
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                )}
                <span>
                  {progress.physical_repair_verified
                    ? copy.repairVerifiedNote
                    : copy.repairNotVerifiedNote}
                </span>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
