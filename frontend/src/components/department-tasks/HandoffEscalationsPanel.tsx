import { useMemo, useState } from 'react';
import { AlertOctagon, ArrowRight, CheckCircle2, Lock, UserCheck } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { EmptyState, ErrorState, LoadingSkeleton } from '../ui/StateViews';
import type {
  AsyncLoadState,
  DepartmentOption,
  HandoffEscalationDetailOut,
  ResolveHandoffDisputeRequest,
  StaffOwnerOption,
} from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';
import { HandoffResolutionModal } from './HandoffResolutionModal';
import { TaskTransferHistory } from './TaskTransferHistory';

export interface HandoffEscalationsPanelProps {
  escalations: HandoffEscalationDetailOut[];
  loadState: AsyncLoadState;
  errorMessage?: string | null;
  canResolve: boolean;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  grievanceReferences?: Record<string, string>;
  onRetry?: () => void;
  onResolve?: (escalationId: string, payload: ResolveHandoffDisputeRequest) => Promise<void>;
}

export function HandoffEscalationsPanel({
  escalations,
  loadState,
  errorMessage,
  canResolve,
  departments,
  staffOwners,
  grievanceReferences = {},
  onRetry,
  onResolve,
}: HandoffEscalationsPanelProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('ALL');
  const [selectedForResolution, setSelectedForResolution] =
    useState<HandoffEscalationDetailOut | null>(null);
  const [resolving, setResolving] = useState(false);

  const deptMap = useMemo(
    () => Object.fromEntries(departments.map((d) => [d.department_id, d.department_name])),
    [departments]
  );
  const ownerMap = useMemo(
    () => Object.fromEntries(staffOwners.map((s) => [s.staff_id, s.full_name])),
    [staffOwners]
  );

  const visible = useMemo(
    () =>
      escalations.filter((item) =>
        statusFilter === 'ALL' ? true : item.escalation.status === statusFilter
      ),
    [escalations, statusFilter]
  );

  const handleConfirmResolve = async (
    escalationId: string,
    payload: ResolveHandoffDisputeRequest
  ) => {
    if (!onResolve) return;
    setResolving(true);
    try {
      await onResolve(escalationId, payload);
      setSelectedForResolution(null);
    } finally {
      setResolving(false);
    }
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
    <section aria-label={copy.escalationsTitle} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-300 pb-2 dark:border-slate-700">
        <div>
          <h3 className="text-base font-semibold text-[#0F2747] dark:text-slate-100">
            {copy.escalationsTitle}
          </h3>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            {copy.escalationsSubtitle} {copy.escalationNoAutoUnfreezeNote}
          </p>
        </div>

        <div className="inline-flex rounded border border-slate-300 bg-white text-xs dark:border-slate-600 dark:bg-slate-900">
          {(['ALL', 'OPEN', 'RESOLVED'] as const).map((tab, idx) => {
            const label =
              tab === 'OPEN'
                ? copy.escalationsFilterOpen
                : tab === 'RESOLVED'
                  ? copy.escalationsFilterResolved
                  : copy.escalationsFilterAll;
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={statusFilter === tab}
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1 font-semibold ${
                  idx > 0 ? 'border-l border-slate-300 dark:border-slate-600' : ''
                } ${
                  statusFilter === tab
                    ? 'bg-[#0F2747] text-white dark:bg-slate-700'
                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {visible.length === 0 || loadState === 'empty' ? (
        <EmptyState title={copy.emptyTitle} description={copy.escalationsSubtitle} />
      ) : (
        <div className="space-y-4">
          {visible.map((item) => {
            const { escalation } = item;
            const isOpen = escalation.status === 'OPEN';
            const ref = grievanceReferences[escalation.grievance_id] ?? escalation.grievance_id;
            const latestBlocked = [...item.transfer_history]
              .reverse()
              .find((t) => t.outcome === 'BLOCKED_LOOP_DETECTED');

            return (
              <article
                key={escalation.escalation_id}
                data-testid={`escalation-card-${escalation.escalation_id}`}
                className="overflow-hidden rounded-md border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
              >
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 ${
                    isOpen
                      ? 'border-red-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800'
                      : 'border-emerald-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                        isOpen
                          ? 'border-red-300 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950/50 dark:text-red-200'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                      }`}
                    >
                      {isOpen ? (
                        <AlertOctagon className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      )}
                      {escalation.status}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {escalation.escalation_id}
                    </span>
                    <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200">
                      {ref}
                    </span>
                    <h4 className="text-sm font-semibold text-[#0F2747] dark:text-slate-100">
                      {item.task_title}
                    </h4>
                  </div>

                  {isOpen && canResolve && onResolve && (
                    <button
                      type="button"
                      onClick={() => setSelectedForResolution(item)}
                      className="rounded border border-[#0F2747] bg-[#0F2747] px-3 py-1 text-xs font-semibold text-white hover:bg-[#16355E] dark:border-sky-600 dark:bg-sky-700 dark:hover:bg-sky-600"
                    >
                      {copy.resolveDisputeBtn}
                    </button>
                  )}
                </div>

                <div className="p-4 space-y-3">
                  {isOpen && (
                    <div className="rounded border border-red-300 border-l-4 border-l-red-700 bg-red-50/80 px-3 py-2 text-xs text-red-950 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100">
                      <span className="font-semibold">{copy.loopDetectedTitle}</span>{' '}
                      <span>{copy.loopDetectedBody}</span>
                    </div>
                  )}

                  <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded border border-slate-200 bg-slate-50/70 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-700 dark:bg-slate-800/40">
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {copy.escalationCycleLabel}
                      </dt>
                      <dd className="mt-0.5 flex flex-wrap items-center gap-1 font-semibold text-slate-900 dark:text-slate-100">
                        {escalation.cycle_path.map((deptId, idx) => (
                          <span key={`${deptId}-${idx}`} className="inline-flex items-center gap-1">
                            <span>{deptMap[deptId] ?? deptId}</span>
                            {idx < escalation.cycle_path.length - 1 && (
                              <ArrowRight className="h-3 w-3 text-red-700 dark:text-red-400" aria-hidden="true" />
                            )}
                          </span>
                        ))}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {copy.escalationAttemptedLabel}
                      </dt>
                      <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                        {deptMap[item.current_department_id] ?? item.current_department_id}
                        {latestBlocked
                          ? ` → ${deptMap[latestBlocked.to_department_id] ?? latestBlocked.to_department_id}`
                          : ''}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {copy.statusLabel}
                      </dt>
                      <dd className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                        {item.handoff_frozen
                          ? copy.escalationFreezeActive
                          : copy.escalationFreezeCleared}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <UserCheck className="h-3 w-3" aria-hidden="true" />
                        {copy.escalationAssignedLabel}
                      </dt>
                      <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                        {escalation.assignment_pending || !escalation.assigned_senior_actor_id
                          ? copy.escalationAssignmentPending
                          : escalation.assigned_senior_actor_id}
                      </dd>
                    </div>
                  </dl>

                  {!isOpen && escalation.resolution_decision && (
                    <div className="rounded border border-emerald-300 border-l-4 border-l-emerald-700 bg-emerald-50/75 px-3 py-2 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100">
                      <p className="font-semibold">
                        {copy.decisionLabels[escalation.resolution_decision]}
                      </p>
                      {escalation.resolution_reason && (
                        <p className="mt-0.5">{escalation.resolution_reason}</p>
                      )}
                      <p className="mt-0.5 text-[11px] opacity-85">
                        {copy.escalationResolvedLabel}: {escalation.resolved_by_actor_id}
                      </p>
                    </div>
                  )}

                  <TaskTransferHistory
                    transfers={item.transfer_history}
                    departmentNames={deptMap}
                    ownerNames={ownerMap}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}

      <HandoffResolutionModal
        detail={selectedForResolution}
        departments={departments}
        staffOwners={staffOwners}
        busy={resolving}
        onConfirm={handleConfirmResolve}
        onClose={() => setSelectedForResolution(null)}
      />
    </section>
  );
}
