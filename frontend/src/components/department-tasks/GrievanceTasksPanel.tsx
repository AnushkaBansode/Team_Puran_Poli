import { Fragment, useMemo, useState } from 'react';
import { AlertOctagon, CheckCircle2, Lock, Plus, ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { EmptyState, ErrorState, LoadingSkeleton } from '../ui/StateViews';
import type {
  AiTaskPlanSuggestionOut,
  AsyncLoadState,
  CompleteTaskRequest,
  CreateTaskPlanRequest,
  DepartmentOption,
  DepartmentTaskOut,
  RecordProgressRequest,
  StaffOwnerOption,
  TaskActorCapabilities,
  TaskTransferAttemptResult,
  TaskTransferRecordOut,
  TransferTaskRequest,
} from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';
import { TaskActionControls } from './TaskActionControls';
import { TaskDependencyGraph } from './TaskDependencyGraph';
import { TaskPlanForm } from './TaskPlanForm';
import { formatTaskDeadline, TaskEffectiveStatusBadge } from './TaskStatusCard';
import { TaskTransferHistory } from './TaskTransferHistory';

export interface GrievanceTasksPanelProps {
  grievanceReference: string;
  grievanceStatus?: string;
  tasks: DepartmentTaskOut[];
  loadState: AsyncLoadState;
  errorMessage?: string | null;
  capabilities: TaskActorCapabilities;
  departments: DepartmentOption[];
  staffOwners: StaffOwnerOption[];
  transferHistoryByTask?: Record<string, TaskTransferRecordOut[]>;
  onRetry?: () => void;
  onStartTask?: (taskId: string) => Promise<void>;
  onRecordProgress?: (taskId: string, payload: RecordProgressRequest) => Promise<void>;
  onCompleteTask?: (taskId: string, payload: CompleteTaskRequest) => Promise<void>;
  onTransferTask?: (
    taskId: string,
    payload: TransferTaskRequest
  ) => Promise<TaskTransferAttemptResult>;
  onLoadTransferHistory?: (taskId: string) => Promise<void>;
  onCreateTaskPlan?: (payload: CreateTaskPlanRequest) => Promise<void>;
  onRequestAiSuggestion?: () => Promise<AiTaskPlanSuggestionOut>;
}

export function GrievanceTasksPanel({
  grievanceReference,
  grievanceStatus,
  tasks,
  loadState,
  errorMessage,
  capabilities,
  departments,
  staffOwners,
  transferHistoryByTask = {},
  onRetry,
  onStartTask,
  onRecordProgress,
  onCompleteTask,
  onTransferTask,
  onLoadTransferHistory,
  onCreateTaskPlan,
  onRequestAiSuggestion,
}: GrievanceTasksPanelProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);

  const [showBuilder, setShowBuilder] = useState(false);
  const [builderSubmitting, setBuilderSubmitting] = useState(false);
  const [openHistoryTaskIds, setOpenHistoryTaskIds] = useState<Record<string, boolean>>({});
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    tone: 'loop' | 'info' | 'error';
    title: string;
    detail: string;
  } | null>(null);

  const deptMap = useMemo(
    () => Object.fromEntries(departments.map((d) => [d.department_id, d.department_name])),
    [departments]
  );
  const ownerMap = useMemo(
    () => Object.fromEntries(staffOwners.map((s) => [s.staff_id, s.full_name])),
    [staffOwners]
  );
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.task_id, t])), [tasks]);

  const blockingRequiredTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.is_required &&
          t.stored_status !== 'COMPLETED' &&
          !(t.stored_status === 'CANCELLED' && t.cancellation_approved_by_admin)
      ),
    [tasks]
  );

  const canShowBuilder = capabilities.canCreatePlan && Boolean(onCreateTaskPlan);

  const toggleHistory = async (taskId: string) => {
    const nextOpen = !openHistoryTaskIds[taskId];
    setOpenHistoryTaskIds((prev) => ({ ...prev, [taskId]: nextOpen }));
    if (nextOpen && onLoadTransferHistory && !transferHistoryByTask[taskId]) {
      try {
        await onLoadTransferHistory(taskId);
      } catch (err) {
        setBanner({
          tone: 'error',
          title: copy.errorTitle,
          detail: err instanceof Error ? err.message : copy.errorTitle,
        });
      }
    }
  };

  const wrapTaskAction = async (taskId: string, fn: () => Promise<void>) => {
    setBusyTaskId(taskId);
    setBanner(null);
    try {
      await fn();
    } catch (err) {
      setBanner({
        tone: 'error',
        title: copy.errorTitle,
        detail: err instanceof Error ? err.message : copy.errorTitle,
      });
      throw err;
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleTransfer = async (taskId: string, payload: TransferTaskRequest) => {
    if (!onTransferTask) return;
    setBusyTaskId(taskId);
    setBanner(null);
    try {
      const result = await onTransferTask(taskId, payload);
      if (result.loop_detected) {
        setBanner({
          tone: 'loop',
          title: copy.loopDetectedTitle,
          detail: result.message || copy.loopDetectedBody,
        });
      } else if (result.already_frozen) {
        setBanner({
          tone: 'loop',
          title: copy.alreadyFrozenTitle,
          detail: result.message || copy.alreadyFrozenBody,
        });
      } else if (result.transferred) {
        setBanner({
          tone: 'info',
          title: copy.transferSuccessTitle,
          detail: result.message,
        });
      }
    } catch (err) {
      setBanner({
        tone: 'error',
        title: copy.errorTitle,
        detail: err instanceof Error ? err.message : copy.errorTitle,
      });
      throw err;
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleCreatePlan = async (payload: CreateTaskPlanRequest) => {
    if (!onCreateTaskPlan) return;
    setBuilderSubmitting(true);
    try {
      await onCreateTaskPlan(payload);
      setShowBuilder(false);
    } finally {
      setBuilderSubmitting(false);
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
    <section aria-label={copy.panelTitle} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-300 pb-2.5 dark:border-slate-700">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-[#0F2747] dark:text-slate-100">
              {copy.panelTitle}
            </h3>
            <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
              {grievanceReference}
            </span>
            {grievanceStatus && (
              <span className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300">
                {grievanceStatus}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            {copy.panelSubtitle}
          </p>
        </div>

        {canShowBuilder && (
          <button
            type="button"
            onClick={() => setShowBuilder((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded border border-[#0F2747] bg-[#0F2747] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#16355E] dark:border-sky-600 dark:bg-sky-700 dark:hover:bg-sky-600"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {showBuilder ? copy.hidePlanFormBtn : copy.createPlanBtn}
          </button>
        )}
      </div>

      {banner && (
        <div
          role={banner.tone === 'error' || banner.tone === 'loop' ? 'alert' : 'status'}
          className={`rounded-md border border-l-4 px-3.5 py-2.5 text-xs ${
            banner.tone === 'loop' || banner.tone === 'error'
              ? 'border-red-300 border-l-red-700 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/35 dark:text-red-100'
              : 'border-emerald-300 border-l-emerald-700 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-100'
          }`}
        >
          <div className="flex items-start gap-2">
            {banner.tone === 'loop' ? (
              <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : banner.tone === 'error' ? (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <div>
              <p className="font-semibold">{banner.title}</p>
              <p className="mt-0.5">{banner.detail}</p>
            </div>
          </div>
        </div>
      )}

      {showBuilder && onCreateTaskPlan && (
        <TaskPlanForm
          departments={departments}
          staffOwners={staffOwners}
          canAssignCrossDepartment={capabilities.canManageCrossDepartment}
          defaultDepartmentId={capabilities.departmentId}
          submitting={builderSubmitting}
          onSubmit={handleCreatePlan}
          onRequestAiSuggestion={onRequestAiSuggestion}
          onCancel={() => setShowBuilder(false)}
        />
      )}

      {tasks.length === 0 || loadState === 'empty' ? (
        <EmptyState
          title={copy.emptyTitle}
          description={copy.emptyDesc}
          actionLabel={canShowBuilder && !showBuilder ? copy.createPlanBtn : undefined}
          onAction={canShowBuilder && !showBuilder ? () => setShowBuilder(true) : undefined}
        />
      ) : (
        <>
          <div
            data-testid="closure-eligibility-banner"
            className={`rounded-md border border-l-4 px-3.5 py-2 text-xs ${
              blockingRequiredTasks.length > 0
                ? 'border-amber-300 border-l-amber-600 bg-amber-50/90 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/30 dark:text-amber-100'
                : 'border-emerald-300 border-l-emerald-700 bg-emerald-50/90 text-emerald-950 dark:border-emerald-700/70 dark:bg-emerald-950/30 dark:text-emerald-100'
            }`}
          >
            <div className="flex items-start gap-2">
              {blockingRequiredTasks.length > 0 ? (
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <p>
                <span className="font-semibold">
                  {blockingRequiredTasks.length > 0
                    ? `${copy.closureBlockedTitle} (${blockingRequiredTasks.length})`
                    : copy.closureEligibleTitle}
                  .
                </span>{' '}
                {blockingRequiredTasks.length > 0
                  ? copy.closureBlockedBody
                  : copy.closureEligibleBody}{' '}
                {copy.closureGrievanceOpenNote}
              </p>
            </div>
          </div>

          <TaskDependencyGraph tasks={tasks} departmentNames={deptMap} />

          <div className="overflow-x-auto rounded-md border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-300 bg-[#0F2747] text-[11px] font-semibold uppercase tracking-wide text-white dark:border-slate-700 dark:bg-slate-800">
                  <th className="px-3 py-2">{copy.planTaskTitleLabel}</th>
                  <th className="px-3 py-2">{copy.departmentLabel}</th>
                  <th className="px-3 py-2">{copy.ownerLabel}</th>
                  <th className="px-3 py-2">{copy.deadlineLabel}</th>
                  <th className="px-3 py-2">{copy.statusLabel}</th>
                  <th className="px-3 py-2">{copy.prerequisitesLabel}</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700/80">
                {tasks.map((task) => {
                  const prereqLabels = task.prerequisite_task_ids.map((pid) => {
                    const p = taskById.get(pid);
                    const label = p
                      ? `${p.title} (${deptMap[p.department_id] ?? p.department_id})`
                      : pid;
                    return {
                      taskId: pid,
                      label,
                      unmet: task.unmet_prerequisite_ids.includes(pid),
                    };
                  });
                  const unmetLabels = prereqLabels.filter((p) => p.unmet);
                  const historyOpen = Boolean(openHistoryTaskIds[task.task_id]);

                  return (
                    <Fragment key={task.task_id}>
                      <tr
                        data-testid={`task-card-${task.task_id}`}
                        className="align-top hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-3 py-2.5 max-w-[230px]">
                          <p className="font-semibold text-[#0F2747] dark:text-slate-100">
                            {task.title}
                          </p>
                          {task.description && (
                            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                              {task.description}
                            </p>
                          )}
                          <div className="mt-1 flex flex-wrap gap-1">
                            <span className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {task.is_required ? copy.requiredBadge : copy.optionalBadge}
                            </span>
                            {task.handoff_frozen && (
                              <span className="rounded border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-900 dark:border-red-700/70 dark:bg-red-950/50 dark:text-red-200">
                                {copy.frozenBadge}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {deptMap[task.department_id] ?? task.department_id}
                        </td>
                        <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {task.owner_staff_id
                            ? ownerMap[task.owner_staff_id] ?? task.owner_staff_id
                            : copy.unassignedOwner}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatTaskDeadline(task.deadline_at) ?? copy.noDeadline}
                        </td>
                        <td className="px-3 py-2.5">
                          <TaskEffectiveStatusBadge status={task.effective_status} />
                          {task.stored_status === 'CANCELLED' && (
                            <div className="mt-1 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                              {task.cancellation_approved_by_admin
                                ? copy.adminWaiverApproved
                                : copy.waiverPending}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 max-w-[200px]">
                          {unmetLabels.length > 0 ? (
                            <span className="font-medium text-amber-900 dark:text-amber-200">
                              {copy.unmetPrerequisitesLabel}:{' '}
                              {unmetLabels.map((p) => p.label).join(', ')}
                            </span>
                          ) : prereqLabels.length > 0 ? (
                            <span className="text-slate-600 dark:text-slate-400">
                              {prereqLabels.map((p) => p.label).join(', ')}
                            </span>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">
                              {copy.noPrerequisites}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            <TaskActionControls
                              task={task}
                              capabilities={capabilities}
                              departments={departments}
                              staffOwners={staffOwners}
                              busyAction={busyTaskId === task.task_id}
                              historyOpen={historyOpen}
                              onStart={
                                onStartTask
                                  ? (id) => wrapTaskAction(id, () => onStartTask(id))
                                  : undefined
                              }
                              onRecordProgress={
                                onRecordProgress
                                  ? (id, payload) =>
                                      wrapTaskAction(id, () => onRecordProgress(id, payload))
                                  : undefined
                              }
                              onComplete={
                                onCompleteTask
                                  ? (id, payload) =>
                                      wrapTaskAction(id, () => onCompleteTask(id, payload))
                                  : undefined
                              }
                              onTransfer={onTransferTask ? handleTransfer : undefined}
                              onToggleHistory={toggleHistory}
                            />
                          </div>
                        </td>
                      </tr>
                      {historyOpen && (
                        <tr className="bg-slate-50/90 dark:bg-slate-950/60">
                          <td colSpan={7} className="px-4 py-3">
                            <TaskTransferHistory
                              transfers={transferHistoryByTask[task.task_id] ?? []}
                              departmentNames={deptMap}
                              ownerNames={ownerMap}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
