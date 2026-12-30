import type { ReactNode } from 'react';
import {
  AlertOctagon,
  Ban,
  CheckCircle2,
  CircleDashed,
  Clock,
  Lock,
  PlayCircle,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { DepartmentTaskOut, EffectiveTaskStatus } from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';

export function TaskEffectiveStatusBadge({ status }: { status: EffectiveTaskStatus }) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const meta: Record<EffectiveTaskStatus, { cls: string; icon: ReactNode }> = {
    READY: {
      cls: 'border-slate-300 bg-slate-100 text-[#0F2747] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100',
      icon: <CircleDashed className="h-3 w-3 shrink-0" aria-hidden="true" />,
    },
    BLOCKED: {
      cls: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200',
      icon: <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />,
    },
    IN_PROGRESS: {
      cls: 'border-[#2A6F8E]/40 bg-[#EFF6F8] text-[#144B5E] dark:border-sky-700/70 dark:bg-sky-950/45 dark:text-sky-200',
      icon: <PlayCircle className="h-3 w-3 shrink-0" aria-hidden="true" />,
    },
    COMPLETED: {
      cls: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/45 dark:text-emerald-200',
      icon: <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />,
    },
    ON_HOLD_DISPUTE: {
      cls: 'border-red-300 bg-red-50 text-red-900 dark:border-red-700/70 dark:bg-red-950/45 dark:text-red-200',
      icon: <AlertOctagon className="h-3 w-3 shrink-0" aria-hidden="true" />,
    },
    CANCELLED: {
      cls: 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400',
      icon: <Ban className="h-3 w-3 shrink-0" aria-hidden="true" />,
    },
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${meta[status].cls}`}
    >
      {meta[status].icon}
      <span>{copy.statusLabels[status]}</span>
    </span>
  );
}

export function formatTaskDeadline(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface TaskStatusCardProps {
  task: DepartmentTaskOut;
  departmentName?: string;
  ownerDisplayName?: string | null;
  prerequisiteLabels?: Array<{ taskId: string; label: string; unmet: boolean }>;
  dependentLabels?: Array<{ taskId: string; label: string }>;
  grievanceReference?: string;
  actions?: ReactNode;
  footer?: ReactNode;
}

/**
 * Compact flat administrative record block for single-task or mobile layouts.
 */
export function TaskStatusCard({
  task,
  departmentName,
  ownerDisplayName,
  prerequisiteLabels = [],
  dependentLabels = [],
  grievanceReference,
  actions,
  footer,
}: TaskStatusCardProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const unmetLabels = prerequisiteLabels.filter((p) => p.unmet);
  const formattedDeadline = formatTaskDeadline(task.deadline_at);

  return (
    <article
      data-testid={`task-card-${task.task_id}`}
      className="rounded-md border border-slate-300 bg-white p-3.5 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-700/80">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-[#0F2747] dark:text-slate-100">
              {task.title}
            </h4>
            {grievanceReference && (
              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {grievanceReference}
              </span>
            )}
          </div>
          {task.description && (
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{task.description}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <TaskEffectiveStatusBadge status={task.effective_status} />
          <span className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {task.is_required ? copy.requiredBadge : copy.optionalBadge}
          </span>
          {task.handoff_frozen && (
            <span className="rounded border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-900 dark:border-red-700/70 dark:bg-red-950/50 dark:text-red-200">
              {copy.frozenBadge}
            </span>
          )}
          {task.stored_status === 'CANCELLED' && (
            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200">
              {task.cancellation_approved_by_admin
                ? copy.adminWaiverApproved
                : copy.waiverPending}
            </span>
          )}
        </div>
      </div>

      <dl className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
        <div>
          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {copy.departmentLabel}
          </dt>
          <dd className="font-medium text-slate-900 dark:text-slate-100">
            {departmentName || task.department_id}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {copy.ownerLabel}
          </dt>
          <dd className="font-medium text-slate-900 dark:text-slate-100">
            {ownerDisplayName || task.owner_staff_id || copy.unassignedOwner}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {copy.deadlineLabel}
          </dt>
          <dd className="font-medium tabular-nums text-slate-900 dark:text-slate-100">
            {formattedDeadline ?? copy.noDeadline}
          </dd>
        </div>
      </dl>

      {(unmetLabels.length > 0 || prerequisiteLabels.length > 0 || dependentLabels.length > 0) && (
        <div className="mt-2.5 space-y-1 text-xs">
          {unmetLabels.length > 0 && (
            <p className="flex items-center gap-1.5 border-l-2 border-amber-600 bg-amber-50/80 px-2.5 py-1 text-amber-950 dark:border-amber-500 dark:bg-amber-950/35 dark:text-amber-100">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="font-semibold">{copy.unmetPrerequisitesLabel}:</span>
              <span>{unmetLabels.map((p) => p.label).join(', ')}</span>
            </p>
          )}
          {prerequisiteLabels.length > 0 && (
            <p className="text-slate-600 dark:text-slate-400">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {copy.prerequisitesLabel}:
              </span>{' '}
              {prerequisiteLabels.map((p) => p.label).join(', ')}
            </p>
          )}
          {dependentLabels.length > 0 && (
            <p className="text-slate-600 dark:text-slate-400">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {copy.dependentsLabel}:
              </span>{' '}
              {dependentLabels.map((d) => d.label).join(', ')}
            </p>
          )}
        </div>
      )}

      {task.latest_evidence_summary && (
        <p className="mt-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
          <span className="font-semibold">
            {copy.evidenceCountLabel}: {task.work_evidence_count}
          </span>{' '}
          ({copy.progressEpochLabel} {task.progress_epoch}) — {task.latest_evidence_summary}
        </p>
      )}

      {actions && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2.5 dark:border-slate-700/80">
          {actions}
        </div>
      )}
      {footer && (
        <div className="mt-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-700/80">
          {footer}
        </div>
      )}
    </article>
  );
}
