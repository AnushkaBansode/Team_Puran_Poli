import { useMemo, useState } from 'react';
import { FlaskConical, Moon, Sun } from 'lucide-react';
import { LANGUAGE_OPTIONS, useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import type {
  AsyncLoadState,
  DepartmentTaskOut,
  HandoffEscalationDetailOut,
  ResolveHandoffDisputeRequest,
  TaskActorCapabilities,
} from '../../types/departmentTask';
import { CitizenTaskProgressSummary } from './CitizenTaskProgressSummary';
import { getDepartmentTaskCopy } from './departmentTaskCopy';
import { DepartmentTaskBoard } from './DepartmentTaskBoard';
import {
  buildPreviewCitizenProgress,
  buildPreviewEscalations,
  buildPreviewLoopTransfers,
  buildPreviewTasks,
  isExtension03PreviewAllowed,
  PREVIEW_DEPARTMENTS,
  PREVIEW_GRIEVANCE_REF,
  PREVIEW_GRIEVANCE_REFS,
  PREVIEW_OWNERS,
} from './departmentTaskPreviewFixtures';
import { GrievanceTasksPanel } from './GrievanceTasksPanel';
import { HandoffEscalationsPanel } from './HandoffEscalationsPanel';

type PreviewScenario = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

function recomputeEffective(tasks: DepartmentTaskOut[]): DepartmentTaskOut[] {
  const byId = new Map(tasks.map((t) => [t.task_id, t]));
  return tasks.map((t) => {
    const unmet = t.prerequisite_task_ids.filter((pid) => byId.get(pid)?.stored_status !== 'COMPLETED');
    let effective = t.effective_status;
    if (t.handoff_frozen || t.stored_status === 'ON_HOLD_DISPUTE') {
      effective = 'ON_HOLD_DISPUTE';
    } else if (t.stored_status === 'COMPLETED' || t.stored_status === 'CANCELLED' || t.stored_status === 'IN_PROGRESS') {
      effective = t.stored_status;
    } else {
      effective = unmet.length > 0 ? 'BLOCKED' : 'READY';
    }
    return { ...t, unmet_prerequisite_ids: unmet, effective_status: effective };
  });
}

export function Extension03PreviewHarness() {
  const { language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const copy = getDepartmentTaskCopy(language);

  const [scenario, setScenario] = useState<PreviewScenario>('A');
  const [tasks, setTasks] = useState<DepartmentTaskOut[]>(() => buildPreviewTasks());
  const [escalations, setEscalations] = useState<HandoffEscalationDetailOut[]>(() =>
    buildPreviewEscalations()
  );
  const [stateVariant, setStateVariant] = useState<AsyncLoadState>('loading');

  // Strict production guard: never render synthetic preview data in production builds.
  if (!isExtension03PreviewAllowed()) {
    return null;
  }

  const adminCaps: TaskActorCapabilities = {
    actorType: 'SUPERVISOR',
    departmentId: null,
    isDistrictAdmin: true,
    canCreatePlan: true,
    canManageCrossDepartment: true,
    canStartTask: true,
    canRecordProgress: true,
    canCompleteTask: true,
    canTransferTask: true,
    canReopenOrCancel: true,
    canResolveEscalations: true,
  };

  const resetAll = () => {
    setTasks(buildPreviewTasks());
    setEscalations(buildPreviewEscalations());
  };

  const handleStart = async (taskId: string) => {
    setTasks((prev) =>
      recomputeEffective(
        prev.map((t) =>
          t.task_id === taskId
            ? { ...t, stored_status: 'IN_PROGRESS', progress_epoch: t.progress_epoch + 1 }
            : t
        )
      )
    );
  };

  const handleComplete = async (taskId: string) => {
    setTasks((prev) =>
      recomputeEffective(
        prev.map((t) =>
          t.task_id === taskId
            ? {
                ...t,
                stored_status: 'COMPLETED',
                completed_at: new Date().toISOString(),
                progress_epoch: t.progress_epoch + 1,
              }
            : t
        )
      )
    );
  };

  const handleResolve = async (
    escalationId: string,
    payload: ResolveHandoffDisputeRequest
  ) => {
    const now = new Date().toISOString();
    setEscalations((prev) =>
      prev.map((item) => {
        if (item.escalation.escalation_id !== escalationId) return item;
        const nextDept =
          payload.decision === 'REASSIGN_AND_UNFREEZE' && payload.winning_department_id
            ? payload.winning_department_id
            : item.current_department_id;
        return {
          ...item,
          current_department_id: nextDept,
          handoff_frozen: false,
          escalation: {
            ...item.escalation,
            status: 'RESOLVED',
            resolution_decision: payload.decision,
            resolution_department_id: nextDept,
            resolution_owner_staff_id: payload.winning_owner_staff_id ?? null,
            resolution_reason: payload.reason,
            resolved_by_actor_id: 'collector_nanded (Demo)',
            resolved_at: now,
          },
          transfer_history: [
            ...item.transfer_history,
            {
              transfer_id: `preview-res-${Date.now()}`,
              task_id: item.escalation.task_id,
              grievance_id: item.escalation.grievance_id,
              seq_num: item.transfer_history.length + 1,
              from_department_id: item.current_department_id,
              to_department_id: nextDept,
              from_owner_staff_id: null,
              to_owner_staff_id: payload.winning_owner_staff_id ?? null,
              reason: payload.reason,
              progress_epoch_at_transfer: item.escalation.progress_epoch_at_loop,
              outcome: 'RESOLVED_BY_SENIOR_OFFICER',
              actor_type: 'SUPERVISOR',
              actor_id: 'collector_nanded (Demo)',
              created_at: now,
            },
          ],
        };
      })
    );
  };

  const scenarioBTasks = useMemo(
    () =>
      tasks.map((t) =>
        t.task_id === 'preview-task-water'
          ? {
              ...t,
              department_id: 'D001',
              stored_status: 'ON_HOLD_DISPUTE' as const,
              effective_status: 'ON_HOLD_DISPUTE' as const,
              handoff_frozen: true,
            }
          : t
      ),
    [tasks]
  );

  const scenarioDTasks = useMemo(() => {
    const base = buildPreviewTasks();
    return recomputeEffective(
      base.map((t) =>
        t.task_id === 'preview-task-water'
          ? { ...t, stored_status: 'COMPLETED' }
          : t
      )
    );
  }, []);

  const citizenProgress = useMemo(() => buildPreviewCitizenProgress(tasks), [tasks]);

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-[#0A1B33] bg-[#0F2747] text-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded border border-amber-300/60 bg-amber-950/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
                {copy.previewBadge}
              </span>
              <span className="text-[11px] text-slate-300">Nanded District Administration — UI Preview</span>
            </div>
            <h1 className="text-base font-semibold text-white">
              Department Dependencies &amp; Hand-off Loops
            </h1>
            <p className="text-[11px] text-slate-300">{copy.previewNotice}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en' | 'hi' | 'mr')}
              className="rounded border border-slate-500 bg-[#16355E] px-2.5 py-1 text-xs font-medium text-white dark:border-slate-600 dark:bg-slate-800"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.nativeLabel}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 rounded border border-slate-500 bg-[#16355E] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E4478] dark:border-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button
              type="button"
              onClick={resetAll}
              className="rounded border border-slate-500 bg-[#16355E] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E4478] dark:border-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700"
            >
              Reset Demo
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6">
        <nav
          className="flex flex-wrap border-b border-slate-300 dark:border-slate-700"
          aria-label="Preview scenarios"
        >
          {(
            [
              ['A', 'A: Parallel & Blocked DAG'],
              ['B', 'B: A → B → A Loop Freeze'],
              ['C', 'C: Senior-Officer Resolution'],
              ['D', 'D: Grievance Open Gate'],
              ['E', 'E: Citizen Progress'],
              ['F', 'F: Loading / Empty / Error'],
            ] as Array<[PreviewScenario, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setScenario(id)}
              aria-pressed={scenario === id}
              className={`-mb-px border-b-2 px-3 py-2 text-xs font-semibold transition ${
                scenario === id
                  ? 'border-[#0F2747] bg-white text-[#0F2747] dark:border-sky-400 dark:bg-slate-900 dark:text-slate-100'
                  : 'border-transparent text-slate-600 hover:border-slate-400 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

      {scenario === 'A' && (
        <div className="space-y-6">
          <GrievanceTasksPanel
            grievanceReference={PREVIEW_GRIEVANCE_REF}
            grievanceStatus="IN_PROGRESS"
            tasks={tasks}
            loadState="ready"
            capabilities={adminCaps}
            departments={PREVIEW_DEPARTMENTS}
            staffOwners={PREVIEW_OWNERS}
            onStartTask={handleStart}
            onCompleteTask={handleComplete}
            onRecordProgress={async (id, payload) => {
              setTasks((prev) =>
                prev.map((t) =>
                  t.task_id === id
                    ? {
                        ...t,
                        progress_epoch: t.progress_epoch + 1,
                        work_evidence_count: t.work_evidence_count + 1,
                        latest_milestone_type: payload.milestone_type,
                        latest_evidence_summary: payload.evidence_summary,
                      }
                    : t
                )
              );
            }}
            onCreateTaskPlan={async () => {}}
          />
          <DepartmentTaskBoard
            tasks={tasks}
            totalAvailable={tasks.length}
            loadState="ready"
            departments={PREVIEW_DEPARTMENTS}
            staffOwners={PREVIEW_OWNERS}
            grievanceReferences={PREVIEW_GRIEVANCE_REFS}
          />
        </div>
      )}

      {scenario === 'B' && (
        <GrievanceTasksPanel
          grievanceReference={PREVIEW_GRIEVANCE_REF}
          grievanceStatus="IN_PROGRESS"
          tasks={scenarioBTasks}
          loadState="ready"
          capabilities={adminCaps}
          departments={PREVIEW_DEPARTMENTS}
          staffOwners={PREVIEW_OWNERS}
          transferHistoryByTask={{ 'preview-task-water': buildPreviewLoopTransfers() }}
        />
      )}

      {scenario === 'C' && (
        <HandoffEscalationsPanel
          escalations={escalations}
          loadState="ready"
          canResolve
          departments={PREVIEW_DEPARTMENTS}
          staffOwners={PREVIEW_OWNERS}
          grievanceReferences={PREVIEW_GRIEVANCE_REFS}
          onResolve={handleResolve}
        />
      )}

      {scenario === 'D' && (
        <GrievanceTasksPanel
          grievanceReference={PREVIEW_GRIEVANCE_REF}
          grievanceStatus="IN_PROGRESS"
          tasks={scenarioDTasks}
          loadState="ready"
          capabilities={adminCaps}
          departments={PREVIEW_DEPARTMENTS}
          staffOwners={PREVIEW_OWNERS}
        />
      )}

      {scenario === 'E' && (
        <CitizenTaskProgressSummary
          progress={citizenProgress}
          grievanceStatus="IN_PROGRESS"
          loadState="ready"
        />
      )}

      {scenario === 'F' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(['loading', 'empty', 'forbidden', 'error'] as AsyncLoadState[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStateVariant(s)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold border ${
                  stateVariant === s
                    ? 'border-indigo-500 bg-indigo-100 text-indigo-950 dark:bg-violet-500/25 dark:text-violet-100'
                    : 'border-indigo-200 text-slate-600 dark:border-violet-400/25 dark:text-[#D8DCEB]'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <GrievanceTasksPanel
            grievanceReference={PREVIEW_GRIEVANCE_REF}
            tasks={stateVariant === 'empty' ? [] : tasks}
            loadState={stateVariant}
            capabilities={adminCaps}
            departments={PREVIEW_DEPARTMENTS}
            staffOwners={PREVIEW_OWNERS}
            onRetry={() => setStateVariant('loading')}
          />
        </div>
      )}
      </main>
    </div>
  );
}
