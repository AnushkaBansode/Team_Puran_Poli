import { useMemo, useState } from 'react';
import { Lock, RotateCcw } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { EmptyState, ErrorState, LoadingSkeleton } from '../ui/StateViews';
import type {
  AsyncLoadState,
  DepartmentOption,
  DepartmentTaskOut,
  EffectiveTaskStatus,
  StaffOwnerOption,
} from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';
import { formatTaskDeadline, TaskEffectiveStatusBadge } from './TaskStatusCard';

export interface DepartmentTaskBoardProps {
  tasks: DepartmentTaskOut[];
  totalAvailable: number;
  hasMore?: boolean;
  loadState: AsyncLoadState;
  errorMessage?: string | null;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  grievanceReferences?: Record<string, string>;
  onRetry?: () => void;
  onInspectGrievance?: (grievanceId: string) => void;
}

const STATUS_FILTERS: EffectiveTaskStatus[] = [
  'READY',
  'BLOCKED',
  'IN_PROGRESS',
  'COMPLETED',
  'ON_HOLD_DISPUTE',
  'CANCELLED',
];

const CONTROL_CLS =
  'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F2747] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export function DepartmentTaskBoard({
  tasks,
  totalAvailable,
  hasMore = false,
  loadState,
  errorMessage,
  departments,
  staffOwners,
  grievanceReferences = {},
  onRetry,
  onInspectGrievance,
}: DepartmentTaskBoardProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const [statusFilter, setStatusFilter] = useState<EffectiveTaskStatus | ''>('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [deadlineFilter, setDeadlineFilter] = useState('');
  const [grievanceQuery, setGrievanceQuery] = useState('');

  const deptMap = useMemo(
    () => Object.fromEntries(departments.map((d) => [d.department_id, d.department_name])),
    [departments]
  );
  const ownerMap = useMemo(
    () => Object.fromEntries(staffOwners.map((s) => [s.staff_id, s.full_name])),
    [staffOwners]
  );
  const taskTitleMap = useMemo(
    () => Object.fromEntries(tasks.map((t) => [t.task_id, t.title])),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    const q = grievanceQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter && task.effective_status !== statusFilter) return false;
      if (ownerFilter) {
        if (ownerFilter === '__unassigned__') {
          if (task.owner_staff_id) return false;
        } else if (task.owner_staff_id !== ownerFilter) {
          return false;
        }
      }
      if (deadlineFilter) {
        if (!task.deadline_at) return false;
        const due = new Date(task.deadline_at).getTime();
        const cutoff = new Date(`${deadlineFilter}T23:59:59Z`).getTime();
        if (Number.isNaN(due) || due > cutoff) return false;
      }
      if (q) {
        const ref = (grievanceReferences[task.grievance_id] ?? task.grievance_id).toLowerCase();
        if (!ref.includes(q) && !task.title.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [tasks, statusFilter, ownerFilter, deadlineFilter, grievanceQuery, grievanceReferences]);

  const counts = useMemo(
    () => ({
      loaded: tasks.length,
      ready: tasks.filter((t) => t.effective_status === 'READY').length,
      blocked: tasks.filter((t) => t.effective_status === 'BLOCKED').length,
      inProgress: tasks.filter((t) => t.effective_status === 'IN_PROGRESS').length,
      disputed: tasks.filter((t) => t.effective_status === 'ON_HOLD_DISPUTE' || t.handoff_frozen)
        .length,
    }),
    [tasks]
  );

  const uniqueOwnerIds = useMemo(
    () => Array.from(new Set(tasks.map((t) => t.owner_staff_id).filter(Boolean))) as string[],
    [tasks]
  );

  const resetFilters = () => {
    setStatusFilter('');
    setOwnerFilter('');
    setDeadlineFilter('');
    setGrievanceQuery('');
  };

  if (loadState === 'loading') {
    return <LoadingSkeleton variant="table" />;
  }

  if (loadState === 'forbidden') {
    return (
      <div
        role="alert"
        className="rounded-md border border-amber-300 border-l-4 border-l-amber-600 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/35 dark:text-amber-100"
      >
        <div className="flex items-start gap-2.5">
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

  return (
    <section aria-label={copy.boardTitle} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-300 pb-2 dark:border-slate-700">
        <div>
          <h3 className="text-base font-semibold text-[#0F2747] dark:text-slate-100">
            {copy.boardTitle}
          </h3>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            {copy.boardSubtitle} {copy.boardSummaryScopeNote}
            {hasMore ? ` (${tasks.length} / ${totalAvailable})` : ''}
          </p>
        </div>
      </div>

      {/* Compact inline summary strip */}
      <dl className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-md border border-slate-300 bg-white text-xs sm:grid-cols-5 sm:divide-x sm:divide-y-0 dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
        {[
          { label: copy.boardTotalReturned, value: counts.loaded },
          { label: copy.boardReadyCount, value: counts.ready },
          { label: copy.boardBlockedCount, value: counts.blocked },
          { label: copy.boardInProgressCount, value: counts.inProgress },
          { label: copy.boardDisputedCount, value: counts.disputed },
        ].map((metric) => (
          <div key={metric.label} className="flex items-baseline justify-between px-3 py-2 sm:block">
            <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {metric.label}
            </dt>
            <dd className="text-base font-bold tabular-nums text-[#0F2747] dark:text-slate-100">
              {metric.value}
            </dd>
          </div>
        ))}
      </dl>

      {/* Flat filter bar */}
      <div className="rounded-md border border-slate-300 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900/70">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {copy.filterStatusLabel}
            </span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as EffectiveTaskStatus | '')}
              className={CONTROL_CLS}
            >
              <option value="">{copy.filterAllStatuses}</option>
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {copy.statusLabels[s]}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {copy.filterOwnerLabel}
            </span>
            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              className={CONTROL_CLS}
            >
              <option value="">{copy.filterAllOwners}</option>
              <option value="__unassigned__">{copy.unassignedOwner}</option>
              {uniqueOwnerIds.map((oid) => (
                <option key={oid} value={oid}>
                  {ownerMap[oid] ?? oid}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {copy.filterDeadlineLabel}
            </span>
            <input
              type="date"
              value={deadlineFilter}
              onChange={(e) => setDeadlineFilter(e.target.value)}
              className={CONTROL_CLS}
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              {copy.filterGrievanceLabel}
            </span>
            <input
              type="text"
              value={grievanceQuery}
              onChange={(e) => setGrievanceQuery(e.target.value)}
              placeholder={copy.filterGrievancePlaceholder}
              className={CONTROL_CLS}
            />
          </label>

          <div className="flex items-end">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {copy.filterResetBtn}
            </button>
          </div>
        </div>
      </div>

      {filteredTasks.length === 0 || loadState === 'empty' ? (
        <EmptyState title={copy.emptyTitle} description={copy.emptyDesc} />
      ) : (
        <div className="overflow-x-auto rounded-md border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900">
          <table className="w-full min-w-[760px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                <th className="px-3 py-2">{copy.grievanceRefLabel}</th>
                <th className="px-3 py-2">{copy.planTaskTitleLabel}</th>
                <th className="px-3 py-2">{copy.ownerLabel}</th>
                <th className="px-3 py-2">{copy.deadlineLabel}</th>
                <th className="px-3 py-2">{copy.statusLabel}</th>
                <th className="px-3 py-2">{copy.boardBlockedByLabel}</th>
                {onInspectGrievance && <th className="px-3 py-2">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700/80">
              {filteredTasks.map((task) => {
                const ref = grievanceReferences[task.grievance_id] ?? task.grievance_id;
                const blocking = task.unmet_prerequisite_ids
                  .map((id) => taskTitleMap[id] ?? id)
                  .join(', ');

                return (
                  <tr
                    key={task.task_id}
                    className="align-top hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {ref}
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-semibold text-[#0F2747] dark:text-slate-100">
                        {task.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {deptMap[task.department_id] ?? task.department_id}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {task.owner_staff_id
                        ? ownerMap[task.owner_staff_id] ?? task.owner_staff_id
                        : copy.unassignedOwner}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatTaskDeadline(task.deadline_at) ?? copy.noDeadline}
                    </td>
                    <td className="px-3 py-2">
                      <TaskEffectiveStatusBadge status={task.effective_status} />
                    </td>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                      {blocking || '—'}
                    </td>
                    {onInspectGrievance && (
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => onInspectGrievance(task.grievance_id)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F2747] hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                        >
                          {copy.boardOpenGrievanceBtn}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
