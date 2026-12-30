import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  MapPin,
  SearchCheck,
  Users,
} from 'lucide-react';
import type { AlertPublicProgressStatus, PublicCivicAlert } from '../../types/civicAlert';
import type { CivicAlertCopy } from './civicAlertCopy';

export type AffectedActionState = 'idle' | 'pending' | 'registered' | 'already' | 'unavailable' | 'error';

export interface CivicAlertCardProps {
  alert: PublicCivicAlert;
  actionState: AffectedActionState;
  actionError?: string | null;
  onMarkAffected: (alertId: string) => void;
  onTrackIncident: (alertId: string) => void;
  copy: CivicAlertCopy;
}

const STATUS_BADGE_CLASSES: Record<AlertPublicProgressStatus, string> = {
  INVESTIGATING:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200',
  WORK_IN_PROGRESS:
    'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-400/40 dark:bg-sky-500/15 dark:text-sky-200',
  RESOLVED:
    'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200',
  WITHDRAWN:
    'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-500/40 dark:bg-slate-600/20 dark:text-slate-300',
  EXPIRED:
    'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-500/40 dark:bg-slate-600/20 dark:text-slate-300',
};

function formatUpdated(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function CivicAlertCard({
  alert,
  actionState,
  actionError = null,
  onMarkAffected,
  onTrackIncident,
  copy,
}: CivicAlertCardProps) {
  const isTerminal =
    alert.is_resolved ||
    alert.public_progress_status === 'WITHDRAWN' ||
    alert.public_progress_status === 'EXPIRED' ||
    actionState === 'unavailable';
  const isDone =
    alert.citizen_already_affected || actionState === 'registered' || actionState === 'already';
  const isPending = actionState === 'pending';
  const updatedText = formatUpdated(alert.updated_at);

  return (
    <article
      className="midnights-card flex h-full flex-col justify-between gap-3.5 rounded-2xl border border-amber-300/65 bg-white p-4 shadow-sm sm:p-5 dark:border-amber-400/35 dark:bg-[#121638]/95"
      aria-label={alert.public_title}
    >
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
              {alert.is_resolved ? (
                <CheckCircle2 className="h-4.5 w-4.5 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4.5 w-4.5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold leading-snug text-[#0B1026] sm:text-base dark:text-[#F5F3FF]">
                {alert.public_title}
              </h3>
              <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-600 dark:text-[#D8DCEB]/80">
                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {alert.broad_location_locality}, {alert.broad_location_taluka}
                </span>
              </p>
            </div>
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
              STATUS_BADGE_CLASSES[alert.public_progress_status]
            }`}
          >
            <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
            {copy.statusLabels[alert.public_progress_status]}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-slate-700 sm:text-sm dark:text-[#D8DCEB]/90">
          {alert.public_summary}
        </p>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-[#D8DCEB]/75">
          <span className="inline-flex items-center gap-1">
            <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {alert.department_name}
          </span>
          <span className="inline-flex items-center gap-1">
            <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {alert.affected_citizen_count} {copy.affectedCountSuffix}
          </span>
          {updatedText && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {copy.updatedPrefix}: {updatedText}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-2.5 border-t border-indigo-100/80 pt-3 dark:border-violet-400/15">
        {/* Live feedback region for screen readers */}
        <div aria-live="polite" className="min-h-0">
          {actionState === 'registered' && (
            <p className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-950 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-100">
              <strong className="font-bold">{copy.affectedDoneBadge}</strong>{' '}
              {copy.affectedRegisteredMsg.replace(copy.affectedDoneBadge, '').trim()}
            </p>
          )}
          {(actionState === 'already' || (alert.citizen_already_affected && actionState === 'idle')) && (
            <p className="rounded-xl border border-emerald-300/80 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-200">
              {copy.affectedAlreadyMsg}
            </p>
          )}
          {actionState === 'unavailable' && (
            <p className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-500/40 dark:bg-slate-600/20 dark:text-slate-200">
              {copy.affectedUnavailableMsg}
            </p>
          )}
          {actionState === 'error' && (
            <p
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-400/40 dark:bg-rose-500/15 dark:text-rose-100"
            >
              {actionError || copy.affectedRetryMsg}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDone ? (
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/60 bg-emerald-100 px-3.5 py-2 text-xs font-bold text-emerald-900 dark:border-emerald-400/40 dark:bg-emerald-500/20 dark:text-emerald-100">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {copy.affectedDoneBadge}
            </span>
          ) : !isTerminal ? (
            <button
              type="button"
              onClick={() => onMarkAffected(alert.alert_id)}
              disabled={isPending}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-65 dark:bg-emerald-400 dark:text-[#061318] dark:hover:bg-emerald-300"
            >
              {isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>
                {isPending
                  ? copy.affectedPendingBtn
                  : actionState === 'error'
                  ? copy.retryBtn
                  : copy.affectedBtn}
              </span>
            </button>
          ) : (
            <span className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 dark:border-slate-500/40 dark:text-slate-300">
              {copy.unavailableAlertBadge}
            </span>
          )}

          <button
            type="button"
            onClick={() => onTrackIncident(alert.alert_id)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 dark:border-violet-400/35 dark:bg-[#171B3D] dark:text-violet-100 dark:hover:bg-violet-500/20"
          >
            <SearchCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.trackBtn}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
