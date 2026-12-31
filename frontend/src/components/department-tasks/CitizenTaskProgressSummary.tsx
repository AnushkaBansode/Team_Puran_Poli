import { CheckCircle2, CircleDashed, Clock, Info, Lock } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { ErrorState, LoadingSkeleton } from '../ui/StateViews';
import type {
  AsyncLoadState,
  CitizenGrievanceTaskProgressOut,
  EffectiveTaskStatus,
} from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';

export interface CitizenTaskProgressSummaryProps {
  progress: CitizenGrievanceTaskProgressOut | null;
  /** Actual parent grievance status from backend; never inferred solely from task counts. */
  grievanceStatus?: string;
  loadState: AsyncLoadState;
  errorMessage?: string | null;
  onRetry?: () => void;
}

export function CitizenTaskProgressSummary({
  progress,
  grievanceStatus,
  loadState,
  errorMessage,
  onRetry,
}: CitizenTaskProgressSummaryProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  if (loadState === 'loading') {
    return <LoadingSkeleton variant="table" />;
  }

  if (loadState === 'forbidden') {
    return (
      <div
        role="alert"
        className="rounded-md border border-amber-300 border-l-4 border-l-amber-600 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-100"
      >
        <div className="flex items-start gap-2">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{copy.forbiddenTitle}</p>
            <p className="mt-0.5">{errorMessage || copy.forbiddenDesc}</p>
          </div>
        </div>
      </div>
    );
  }

  if (loadState === 'error') {
    return <ErrorState message={errorMessage || copy.errorTitle} onRetry={onRetry} />;
  }

  if (!progress || !progress.has_linked_tasks || progress.items.length === 0) {
    return (
      <section
        aria-label={copy.citizenTitle}
        className="rounded-md border border-slate-300 bg-white p-4 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
      >
        <h4 className="text-sm font-semibold text-[#0F2747] dark:text-slate-100">
          {copy.citizenTitle}
        </h4>
        <p className="mt-1">{copy.citizenNoTasks}</p>
      </section>
    );
  }

  const allCompleted =
    progress.total_task_count > 0 && progress.completed_task_count >= progress.total_task_count;
  const backendConfirmedResolved =
    grievanceStatus === 'RESOLVED' || grievanceStatus === 'CLOSED';
  const pct =
    progress.total_task_count > 0
      ? Math.round((progress.completed_task_count / progress.total_task_count) * 100)
      : 0;

  const iconForStatus = (status: EffectiveTaskStatus) => {
    if (status === 'COMPLETED') {
      return <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />;
    }
    if (status === 'IN_PROGRESS') {
      return <Clock className="h-4 w-4 text-[#1D6F72] dark:text-teal-400 shrink-0" aria-hidden="true" />;
    }
    return <CircleDashed className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />;
  };

  return (
    <section
      aria-label={copy.citizenTitle}
      className="overflow-hidden rounded-md border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-800/80">
        <div>
          <h4 className="text-sm font-semibold text-[#0F2747] dark:text-slate-100">
            {copy.citizenTitle}
          </h4>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">{copy.citizenSubtitle}</p>
        </div>
        <span className="rounded border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#0F2747] dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
          {progress.completed_task_count} / {progress.total_task_count} {copy.citizenCompletedLabel}
        </span>
      </div>

      <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800">
        <div
          className="h-full bg-[#1D6F72] dark:bg-teal-500"
          style={{ width: `${pct}%` }}
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${progress.completed_task_count} / ${progress.total_task_count} ${copy.citizenCompletedLabel}`}
        />
      </div>

      {/* Strictly public-safe fields only */}
      <ul className="divide-y divide-slate-200 dark:divide-slate-700/80">
        {progress.items.map((item, idx) => (
          <li
            key={`${item.department_name}-${idx}`}
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {iconForStatus(item.public_status)}
              <div className="min-w-0">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  {item.department_name}
                </p>
                <p className="text-slate-600 dark:text-slate-400">{item.title}</p>
              </div>
            </div>
            <span className="font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
              {copy.citizenStatusLabels[item.public_status]}
            </span>
          </li>
        ))}
      </ul>

      {allCompleted && (
        <div
          data-testid="citizen-resolution-notice"
          className="flex items-start gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1D6F72] dark:text-teal-400" aria-hidden="true" />
          <p>
            {backendConfirmedResolved
              ? copy.citizenGrievanceResolvedNote
              : copy.citizenGrievanceStillOpenNote}
          </p>
        </div>
      )}
    </section>
  );
}
