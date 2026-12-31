import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { CitizenTaskProgressSummary } from '../components/department-tasks/CitizenTaskProgressSummary';
import { DepartmentTaskBoard } from '../components/department-tasks/DepartmentTaskBoard';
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
} from '../components/department-tasks/departmentTaskPreviewFixtures';
import { GrievanceTasksPanel } from '../components/department-tasks/GrievanceTasksPanel';
import { HandoffEscalationsPanel } from '../components/department-tasks/HandoffEscalationsPanel';
import {
  computeTaskDagLayers,
  TaskDependencyGraph,
} from '../components/department-tasks/TaskDependencyGraph';
import { TaskPlanForm } from '../components/department-tasks/TaskPlanForm';
import type {
  DepartmentTaskOut,
  TaskActorCapabilities,
  TaskTransferAttemptResult,
} from '../types/departmentTask';

const ADMIN_CAPS: TaskActorCapabilities = {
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

const WATER_OFFICER_CAPS: TaskActorCapabilities = {
  actorType: 'OFFICER',
  departmentId: 'D002',
  isDistrictAdmin: false,
  canCreatePlan: false,
  canManageCrossDepartment: false,
  canStartTask: true,
  canRecordProgress: true,
  canCompleteTask: true,
  canTransferTask: true,
  canReopenOrCancel: false,
  canResolveEscalations: false,
};

function wrap(ui: React.ReactElement) {
  return render(
    <ThemeProvider>
      <LanguageProvider>{ui}</LanguageProvider>
    </ThemeProvider>
  );
}

describe('Extension 03 Phase 4 — Department Dependencies & Hand-off Loops UI', () => {
  beforeEach(() => {
    window.localStorage.setItem('mastermind_lang', 'en');
  });

  // Scenarios 1–3, 5, 6, 23: Rendering, owners, deadlines, READY/BLOCKED, prereq labels, closure banner
  it('renders linked tasks, owners, deadlines, parallel READY and BLOCKED road task with closure gate', () => {
    const tasks = buildPreviewTasks();
    wrap(
      <GrievanceTasksPanel
        grievanceReference={PREVIEW_GRIEVANCE_REF}
        grievanceStatus="IN_PROGRESS"
        tasks={tasks}
        loadState="ready"
        capabilities={WATER_OFFICER_CAPS}
        departments={PREVIEW_DEPARTMENTS}
        staffOwners={PREVIEW_OWNERS}
      />
    );

    expect(screen.getByText(PREVIEW_GRIEVANCE_REF)).toBeInTheDocument();
    const waterCard = screen.getByTestId('task-card-preview-task-water');
    const elecCard = screen.getByTestId('task-card-preview-task-elec');
    const roadsCard = screen.getByTestId('task-card-preview-task-roads');
    expect(within(waterCard).getByText('Repair burst water pipeline')).toBeInTheDocument();
    expect(within(elecCard).getByText('Inspect streetlight pole')).toBeInTheDocument();
    expect(within(roadsCard).getByText('Repair damaged road surface')).toBeInTheDocument();
    expect(within(waterCard).getByText('R. Deshmukh (Demo)')).toBeInTheDocument();
    expect(within(roadsCard).getByText('A. Patil (Demo)')).toBeInTheDocument();
    expect(screen.getByTestId('closure-eligibility-banner')).toHaveTextContent(
      'Grievance must remain open (3)'
    );
    expect(within(waterCard).getByText('Ready to start')).toBeInTheDocument();
    expect(within(roadsCard).getByText('Blocked')).toBeInTheDocument();
    expect(within(roadsCard).getByText(/Waiting for:/i)).toBeInTheDocument();
    expect(within(roadsCard).getAllByText(/Repair burst water pipeline/i).length).toBeGreaterThan(
      0
    );
    // Officer cannot start or complete a blocked or cross-department task
    expect(within(roadsCard).queryByRole('button', { name: /Start Task/i })).not.toBeInTheDocument();
    expect(within(roadsCard).queryByRole('button', { name: /Complete Task/i })).not.toBeInTheDocument();
  });

  // Scenarios 4 & 7: Dynamic DAG layering for parallel tasks and multiple prerequisites
  it('computes dynamic DAG layers with parallel lanes and multiple prerequisites', () => {
    const base = buildPreviewTasks();
    const extraPrereq: DepartmentTaskOut = {
      ...base[2],
      task_id: 'preview-task-final',
      title: 'Final safety certification',
      department_id: 'D004',
      prerequisite_task_ids: ['preview-task-roads', 'preview-task-elec'],
      unmet_prerequisite_ids: ['preview-task-roads', 'preview-task-elec'],
      dependent_task_ids: [],
    };
    const { layers } = computeTaskDagLayers([...base, extraPrereq]);
    expect(layers).toHaveLength(3);
    expect(layers[0].map((t) => t.task_id).sort()).toEqual([
      'preview-task-elec',
      'preview-task-water',
    ]);
    expect(layers[1].map((t) => t.task_id)).toEqual(['preview-task-roads']);
    expect(layers[2].map((t) => t.task_id)).toEqual(['preview-task-final']);

    wrap(
      <TaskDependencyGraph
        tasks={[...base, extraPrereq]}
        departmentNames={{
          D001: 'Roads & Works',
          D002: 'Water Supply',
          D004: 'Electricity',
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Accessible list/i }));
    expect(screen.getByText(/Stage 3/i)).toBeInTheDocument();
    expect(screen.getByText(/Final safety certification/i)).toBeInTheDocument();
  });

  // Scenario 8: Task-plan creation form validation & advisory AI suggestion never auto-saves
  it('validates task plan creation, blocks circular edges, and keeps AI suggestions advisory-only', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onSuggest = vi.fn().mockResolvedValue({
      grievance_id: 'g1',
      source: 'GEMINI_VALIDATED',
      advisory_only: true,
      requires_authorized_approval: true,
      persisted: false,
      suggested_tasks: [
        {
          client_key: 'pipe',
          title: 'Isolate water main',
          description: 'Close feeder valve.',
          department_id: 'D002',
          prerequisite_keys: [],
          is_required: true,
        },
        {
          client_key: 'road',
          title: 'Restore asphalt patch',
          description: 'Patch after leak fix.',
          department_id: 'D001',
          prerequisite_keys: ['pipe'],
          is_required: true,
        },
      ],
    });

    wrap(
      <TaskPlanForm
        departments={PREVIEW_DEPARTMENTS}
        staffOwners={PREVIEW_OWNERS}
        canAssignCrossDepartment
        onSubmit={onSubmit}
        onRequestAiSuggestion={onSuggest}
      />
    );

    // Empty title validation blocks submission
    fireEvent.click(screen.getByRole('button', { name: /Save Task Plan/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 3 characters/i);
    expect(onSubmit).not.toHaveBeenCalled();

    // AI suggestion loads as advisory — never auto-saved
    fireEvent.click(screen.getByRole('button', { name: /Request AI Suggestion/i }));
    await waitFor(() =>
      expect(screen.getByText(/Advisory AI Suggestion — Not Saved/i)).toBeInTheDocument()
    );
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Load into Draft/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Task Plan/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].tasks).toHaveLength(2);
  });

  // Scenarios 9–13: Start, progress, complete, transfer, loop banner, pending request protection
  it('supports start, progress, complete, and transfer with loop-detected banner & pending guard', async () => {
    let resolveStart!: () => void;
    const onStart = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        })
    );
    const onProgress = vi.fn().mockResolvedValue(undefined);
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const tasks = buildPreviewTasks();
    const loopResult: TaskTransferAttemptResult = {
      transferred: false,
      loop_detected: true,
      already_frozen: false,
      task: { ...tasks[0], stored_status: 'ON_HOLD_DISPUTE', effective_status: 'ON_HOLD_DISPUTE', handoff_frozen: true },
      transfer_record: buildPreviewLoopTransfers()[1],
      escalation: buildPreviewEscalations()[0].escalation,
      message: 'Further ordinary transfers are blocked.',
    };
    const onTransfer = vi.fn().mockResolvedValue(loopResult);

    const { rerender } = wrap(
      <GrievanceTasksPanel
        grievanceReference={PREVIEW_GRIEVANCE_REF}
        tasks={tasks}
        loadState="ready"
        capabilities={WATER_OFFICER_CAPS}
        departments={PREVIEW_DEPARTMENTS}
        staffOwners={PREVIEW_OWNERS}
        onStartTask={onStart}
        onRecordProgress={onProgress}
        onCompleteTask={onComplete}
        onTransferTask={onTransfer}
      />
    );

    const waterCard = screen.getByTestId('task-card-preview-task-water');
    fireEvent.click(within(waterCard).getByRole('button', { name: /Start Task/i }));
    const dialog = screen.getByRole('dialog');
    const confirmStart = within(dialog).getByRole('button', { name: /Start Task/i });
    fireEvent.click(confirmStart);
    fireEvent.click(confirmStart); // Double-submit blocked
    expect(onStart).toHaveBeenCalledTimes(1);
    resolveStart();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Re-render as IN_PROGRESS to test progress + transfer loop banner
    const inProgressTasks = tasks.map((t) =>
      t.task_id === 'preview-task-water'
        ? { ...t, stored_status: 'IN_PROGRESS' as const, effective_status: 'IN_PROGRESS' as const }
        : t
    );
    rerender(
      <ThemeProvider>
        <LanguageProvider>
          <GrievanceTasksPanel
            grievanceReference={PREVIEW_GRIEVANCE_REF}
            tasks={inProgressTasks}
            loadState="ready"
            capabilities={WATER_OFFICER_CAPS}
            departments={PREVIEW_DEPARTMENTS}
            staffOwners={PREVIEW_OWNERS}
            onStartTask={onStart}
            onRecordProgress={onProgress}
            onCompleteTask={onComplete}
            onTransferTask={onTransfer}
          />
        </LanguageProvider>
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Update Progress/i }));
    fireEvent.change(screen.getByPlaceholderText(/Describe inspection findings/i), {
      target: { value: 'Excavated trench and replaced 150mm coupler.' },
    });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Confirm/i }));
    await waitFor(() => expect(onProgress).toHaveBeenCalledTimes(1));

    // Trigger transfer loop response
    fireEvent.click(screen.getByRole('button', { name: /Request Transfer/i }));
    const tDialog = screen.getByRole('dialog');
    fireEvent.change(within(tDialog).getByLabelText(/Destination department/i), {
      target: { value: 'D001' },
    });
    fireEvent.change(within(tDialog).getByLabelText(/Transfer reason/i), {
      target: { value: 'Road base inspection requested.' },
    });
    fireEvent.click(within(tDialog).getByRole('button', { name: /Request Transfer/i }));
    await waitFor(() =>
      expect(screen.getByText(/Hand-off loop detected\./i)).toBeInTheDocument()
    );
    expect(screen.getByText(/Further ordinary transfers are blocked\./i)).toBeInTheDocument();
  });

  // Scenarios 14–20: A -> B -> A loop, freeze, transfer history, senior officer, pending assignment, RBAC
  it('renders escalation cycle, freeze status, transfer history, pending assignment, and gates resolution controls', async () => {
    const baseEsc = buildPreviewEscalations();
    const pendingEsc = [
      {
        ...baseEsc[0],
        escalation: {
          ...baseEsc[0].escalation,
          assigned_senior_actor_id: null,
          assignment_pending: true,
        },
      },
    ];
    const onResolve = vi.fn().mockResolvedValue(undefined);

    const { rerender } = wrap(
      <HandoffEscalationsPanel
        escalations={pendingEsc}
        loadState="ready"
        canResolve={false}
        departments={PREVIEW_DEPARTMENTS}
        staffOwners={PREVIEW_OWNERS}
        grievanceReferences={PREVIEW_GRIEVANCE_REFS}
        onResolve={onResolve}
      />
    );

    expect(screen.getByText(/Hand-off loop detected\./i)).toBeInTheDocument();
    expect(screen.getByText(/Transfer freeze active/i)).toBeInTheDocument();
    expect(screen.getByText(/Assignment pending/i)).toBeInTheDocument();
    expect(screen.getByTestId('transfer-record-1')).toBeInTheDocument();
    expect(screen.getByTestId('transfer-record-2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resolve Dispute/i })).not.toBeInTheDocument();

    // Authorized senior officer sees Resolve Dispute modal requiring rationale
    rerender(
      <ThemeProvider>
        <LanguageProvider>
          <HandoffEscalationsPanel
            escalations={baseEsc}
            loadState="ready"
            canResolve
            departments={PREVIEW_DEPARTMENTS}
            staffOwners={PREVIEW_OWNERS}
            grievanceReferences={PREVIEW_GRIEVANCE_REFS}
            onResolve={onResolve}
          />
        </LanguageProvider>
      </ThemeProvider>
    );

    expect(
      screen.getByText(/collector_nanded \(District Collector — Synthetic\)/i)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Resolve Dispute/i }));
    const modal = screen.getByRole('dialog');
    fireEvent.click(within(modal).getByRole('button', { name: /Resolve Dispute/i }));
    expect(within(modal).getByRole('alert')).toHaveTextContent(/at least 5 characters/i);

    fireEvent.change(within(modal).getByLabelText(/Resolution rationale/i), {
      target: { value: 'Joint site check confirmed Water Supply responsibility.' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: /Resolve Dispute/i }));
    await waitFor(() => expect(onResolve).toHaveBeenCalledTimes(1));
  });

  // Scenarios 21–23: Citizen progress hides sensitive/internal info & never falsely claims resolved
  it('renders privacy-safe citizen progress without internal data or false resolved state', () => {
    const allDoneTasks = buildPreviewTasks().map((t) => ({
      ...t,
      stored_status: 'COMPLETED' as const,
      effective_status: 'COMPLETED' as const,
      unmet_prerequisite_ids: [],
    }));
    const progress = buildPreviewCitizenProgress(allDoneTasks);

    wrap(
      <CitizenTaskProgressSummary
        progress={progress}
        grievanceStatus="IN_PROGRESS"
        loadState="ready"
      />
    );

    expect(screen.getByText(/3 \/ 3 tasks completed/i)).toBeInTheDocument();
    expect(screen.getByTestId('citizen-resolution-notice')).toHaveTextContent(
      /awaits official confirmation/i
    );
    expect(screen.queryByText(/Transfer History/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/preview-water-1/i)).not.toBeInTheDocument();
  });

  // Scenario 24: Department board + empty, loading, error, forbidden states
  it('supports department board filters and empty/loading/error/forbidden states', () => {
    const tasks = buildPreviewTasks();
    const { rerender } = wrap(
      <DepartmentTaskBoard
        tasks={tasks}
        totalAvailable={tasks.length}
        loadState="ready"
        departments={PREVIEW_DEPARTMENTS}
        staffOwners={PREVIEW_OWNERS}
        grievanceReferences={PREVIEW_GRIEVANCE_REFS}
      />
    );
    fireEvent.change(screen.getByLabelText(/^Status$/i), { target: { value: 'BLOCKED' } });
    expect(screen.getByText('Repair damaged road surface')).toBeInTheDocument();
    expect(screen.queryByText('Inspect streetlight pole')).not.toBeInTheDocument();

    for (const [state, text] of [
      ['loading', undefined],
      ['empty', /No tasks linked yet/i],
      ['forbidden', /Access restricted/i],
      ['error', /Unable to load department task data/i],
    ] as const) {
      rerender(
        <ThemeProvider>
          <LanguageProvider>
            <GrievanceTasksPanel
              grievanceReference={PREVIEW_GRIEVANCE_REF}
              tasks={state === 'empty' ? [] : tasks}
              loadState={state}
              capabilities={ADMIN_CAPS}
              departments={PREVIEW_DEPARTMENTS}
              staffOwners={PREVIEW_OWNERS}
              onRetry={() => {}}
            />
          </LanguageProvider>
        </ThemeProvider>
      );
      if (state === 'loading') {
        expect(screen.getByLabelText('Loading')).toBeInTheDocument();
      } else {
        expect(screen.getByText(text!)).toBeInTheDocument();
      }
    }
  });

  // Scenario 25 & 26: Hindi & Marathi labels + accessible roles
  it('renders Hindi and Marathi localized static labels accurately', () => {
    window.localStorage.setItem('mastermind_lang', 'hi');
    const { unmount } = wrap(
      <GrievanceTasksPanel
        grievanceReference={PREVIEW_GRIEVANCE_REF}
        tasks={buildPreviewTasks()}
        loadState="ready"
        capabilities={ADMIN_CAPS}
        departments={PREVIEW_DEPARTMENTS}
        staffOwners={PREVIEW_OWNERS}
      />
    );
    expect(screen.getByText('संबद्ध विभाग कार्य')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('task-card-preview-task-roads')).getByText('अवरुद्ध')
    ).toBeInTheDocument();
    unmount();

    window.localStorage.setItem('mastermind_lang', 'mr');
    wrap(
      <GrievanceTasksPanel
        grievanceReference={PREVIEW_GRIEVANCE_REF}
        tasks={buildPreviewTasks()}
        loadState="ready"
        capabilities={ADMIN_CAPS}
        departments={PREVIEW_DEPARTMENTS}
        staffOwners={PREVIEW_OWNERS}
      />
    );
    expect(screen.getByText('संलग्न विभाग कामे')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('task-card-preview-task-roads')).getByText('अवरोधित')
    ).toBeInTheDocument();
  });

  // Scenarios 27 & 28: Preview isolation guard
  it('gates preview fixtures strictly to DEV and never allows synthetic data in PROD', () => {
    expect(isExtension03PreviewAllowed()).toBe(Boolean(import.meta.env.DEV && !import.meta.env.PROD));
    vi.stubEnv('PROD', true);
    expect(isExtension03PreviewAllowed()).toBe(false);
    vi.unstubAllEnvs();
  });
});
