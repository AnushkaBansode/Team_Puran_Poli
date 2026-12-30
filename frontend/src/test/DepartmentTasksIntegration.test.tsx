import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import {
  ApiError,
  STAFF_AUTH_CHANGED_EVENT,
  setDevStaffPreviewActive,
} from '../services/apiClient';
import {
  createDepartmentTaskApiProvider,
  deriveTaskActorCapabilities,
  formatSafeTaskApiError,
} from '../services/departmentTaskService';
import { ConnectedCitizenTaskProgressSummary } from '../components/department-tasks/ConnectedCitizenTaskProgressSummary';
import { ConnectedDepartmentTaskBoard } from '../components/department-tasks/ConnectedDepartmentTaskBoard';
import { ConnectedGrievanceTasksPanel } from '../components/department-tasks/ConnectedGrievanceTasksPanel';
import { ConnectedHandoffEscalationsPanel } from '../components/department-tasks/ConnectedHandoffEscalationsPanel';
import { Extension03PreviewHarness } from '../components/department-tasks/Extension03PreviewHarness';
import type {
  CitizenGrievanceTaskProgressOut,
  DepartmentOption,
  DepartmentTaskDataProvider,
  DepartmentTaskOut,
  HandoffEscalationDetailOut,
  StaffOwnerOption,
  TaskListResponse,
  TaskTransferAttemptResult,
  TaskTransferRecordOut,
} from '../types/departmentTask';

const DEPTS: DepartmentOption[] = [
  { department_id: 'D002', department_name: 'Water Supply' },
  { department_id: 'D004', department_name: 'Electricity' },
  { department_id: 'D001', department_name: 'Roads & Works' },
];

const OWNERS: StaffOwnerOption[] = [
  { staff_id: 'st-water-1', full_name: 'Water Engineer', department_id: 'D002' },
  { staff_id: 'st-elec-1', full_name: 'Elec Engineer', department_id: 'D004' },
  { staff_id: 'st-roads-1', full_name: 'Roads Engineer', department_id: 'D001' },
];

function makeTasks(waterStatus: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' = 'PENDING'): DepartmentTaskOut[] {
  const base = '2026-12-30T10:00:00Z';
  const roadsBlocked = waterStatus !== 'COMPLETED';
  return [
    {
      task_id: 't-water',
      grievance_id: 'g-1',
      plan_key: 'bp:water',
      title: 'Repair burst water pipeline',
      description: 'Isolate valve and fix main.',
      department_id: 'D002',
      owner_staff_id: 'st-water-1',
      deadline_at: '2026-12-31T17:00:00Z',
      stored_status: waterStatus,
      effective_status: waterStatus === 'PENDING' ? 'READY' : waterStatus,
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: waterStatus === 'PENDING' ? 0 : 1,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: [],
      unmet_prerequisite_ids: [],
      dependent_task_ids: ['t-roads'],
      completed_at: waterStatus === 'COMPLETED' ? base : null,
      created_by_actor_id: 'district_admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
    {
      task_id: 't-elec',
      grievance_id: 'g-1',
      plan_key: 'bp:elec',
      title: 'Inspect streetlight pole',
      description: 'Verify electrical safety.',
      department_id: 'D004',
      owner_staff_id: 'st-elec-1',
      deadline_at: '2026-12-31T17:00:00Z',
      stored_status: 'PENDING',
      effective_status: 'READY',
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: 0,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: [],
      unmet_prerequisite_ids: [],
      dependent_task_ids: [],
      completed_at: null,
      created_by_actor_id: 'district_admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
    {
      task_id: 't-roads',
      grievance_id: 'g-1',
      plan_key: 'bp:roads',
      title: 'Repair damaged road surface',
      description: 'Resurface road after pipe fix.',
      department_id: 'D001',
      owner_staff_id: 'st-roads-1',
      deadline_at: '2027-01-02T17:00:00Z',
      stored_status: 'PENDING',
      effective_status: roadsBlocked ? 'BLOCKED' : 'READY',
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: 0,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: ['t-water'],
      unmet_prerequisite_ids: roadsBlocked ? ['t-water'] : [],
      dependent_task_ids: [],
      completed_at: null,
      created_by_actor_id: 'district_admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
  ];
}

function makeTransfers(): TaskTransferRecordOut[] {
  return [
    {
      transfer_id: 'tr-1',
      task_id: 't-water',
      grievance_id: 'g-1',
      seq_num: 1,
      from_department_id: 'D002',
      to_department_id: 'D001',
      from_owner_staff_id: 'st-water-1',
      to_owner_staff_id: 'st-roads-1',
      reason: 'Sub-base inspection needed',
      progress_epoch_at_transfer: 0,
      outcome: 'TRANSFERRED',
      actor_type: 'OFFICER',
      actor_id: 'off_water',
      created_at: '2026-12-30T10:15:00Z',
    },
    {
      transfer_id: 'tr-2',
      task_id: 't-water',
      grievance_id: 'g-1',
      seq_num: 2,
      from_department_id: 'D001',
      to_department_id: 'D002',
      from_owner_staff_id: 'st-roads-1',
      to_owner_staff_id: 'st-water-1',
      reason: 'Valve still leaking',
      progress_epoch_at_transfer: 0,
      outcome: 'BLOCKED_LOOP_DETECTED',
      actor_type: 'OFFICER',
      actor_id: 'off_roads',
      created_at: '2026-12-30T11:00:00Z',
    },
  ];
}

function makeEscalations(status: 'OPEN' | 'RESOLVED' = 'OPEN'): HandoffEscalationDetailOut[] {
  return [
    {
      escalation: {
        escalation_id: 'esc-1',
        task_id: 't-water',
        grievance_id: 'g-1',
        cycle_path: ['D002', 'D001', 'D002'],
        progress_epoch_at_loop: 0,
        status,
        assigned_senior_actor_id: 'collector_nanded (District Collector)',
        assignment_pending: false,
        resolution_decision: status === 'RESOLVED' ? 'CONFIRM_CURRENT_OWNER' : null,
        resolution_department_id: status === 'RESOLVED' ? 'D002' : null,
        resolution_owner_staff_id: status === 'RESOLVED' ? 'st-water-1' : null,
        resolution_reason: status === 'RESOLVED' ? 'Confirmed water scope' : null,
        resolved_by_actor_id: status === 'RESOLVED' ? 'district_admin' : null,
        resolved_at: status === 'RESOLVED' ? '2026-12-30T12:00:00Z' : null,
        created_at: '2026-12-30T11:00:00Z',
      },
      task_title: 'Repair burst water pipeline',
      current_department_id: 'D001',
      handoff_frozen: status === 'OPEN',
      transfer_history: makeTransfers(),
    },
  ];
}

function makeMockProvider(overrides: Partial<DepartmentTaskDataProvider> = {}): DepartmentTaskDataProvider {
  const listResp: TaskListResponse = {
    grievance_id: 'g-1',
    items: makeTasks(),
    total: 3,
    limit: 100,
    offset: 0,
    has_more: false,
  };
  return {
    listMyTasks: vi.fn().mockResolvedValue(listResp),
    listGrievanceTasks: vi.fn().mockResolvedValue(listResp),
    createTaskPlan: vi.fn().mockResolvedValue(listResp),
    addDependency: vi.fn(),
    suggestTaskPlan: vi.fn(),
    startTask: vi.fn().mockResolvedValue(makeTasks('IN_PROGRESS')[0]),
    recordProgress: vi.fn().mockResolvedValue(makeTasks('IN_PROGRESS')[0]),
    completeTask: vi.fn().mockResolvedValue(makeTasks('COMPLETED')[0]),
    reopenTask: vi.fn(),
    cancelTask: vi.fn(),
    transferTask: vi.fn(),
    listTaskTransfers: vi.fn().mockResolvedValue(makeTransfers()),
    listHandoffEscalations: vi.fn().mockResolvedValue({ items: makeEscalations('OPEN'), total: 1 }),
    resolveHandoffEscalation: vi.fn(),
    getCitizenProgress: vi.fn().mockResolvedValue({
      public_reference: 'GRV-2026-100',
      has_linked_tasks: true,
      total_task_count: 3,
      completed_task_count: 1,
      items: [
        { department_name: 'Water Supply', title: 'Repair burst water pipeline', public_status: 'COMPLETED', is_required: true, updated_at: '2026-12-30T10:00:00Z' },
        { department_name: 'Electricity', title: 'Inspect streetlight pole', public_status: 'IN_PROGRESS', is_required: true, updated_at: '2026-12-30T10:00:00Z' },
        { department_name: 'Roads & Works', title: 'Repair damaged road surface', public_status: 'BLOCKED', is_required: true, updated_at: '2026-12-30T10:00:00Z' },
      ],
    } satisfies CitizenGrievanceTaskProgressOut),
    ...overrides,
  };
}

function wrap(ui: React.ReactElement) {
  return render(
    <ThemeProvider>
      <LanguageProvider>{ui}</LanguageProvider>
    </ThemeProvider>
  );
}

describe('Extension 03 Phase 5A — API Integration & Safety', () => {
  beforeEach(() => {
    window.localStorage.setItem('mastermind_lang', 'en');
    window.sessionStorage.clear();
    setDevStaffPreviewActive(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // 1, 10, 23: API service parses structured HTTP 409 loop response & rejects malformed payloads
  it('parses structured HTTP 409 hand-off loop response and rejects malformed API payloads', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'tok-off-1');
    const frozenTasks = makeTasks();
    const frozenWater: DepartmentTaskOut = {
      ...frozenTasks[0],
      stored_status: 'ON_HOLD_DISPUTE',
      effective_status: 'ON_HOLD_DISPUTE',
      handoff_frozen: true,
    };
    const loopPayload: TaskTransferAttemptResult = {
      transferred: false,
      loop_detected: true,
      already_frozen: false,
      task: frozenWater,
      transfer_record: makeTransfers()[1],
      escalation: makeEscalations('OPEN')[0].escalation,
      message: 'Hand-off loop detected. Further ordinary transfers frozen.',
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify(loopPayload), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ garbage: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    const api = createDepartmentTaskApiProvider('OFFICER');
    const res = await api.transferTask('t-water', {
      to_department_id: 'D002',
      reason: 'Returning unchanged task',
    });
    expect(res.loop_detected).toBe(true);
    expect(res.task.handoff_frozen).toBe(true);
    expect(res.escalation?.assigned_senior_actor_id).toBe('collector_nanded (District Collector)');

    await expect(api.listGrievanceTasks('GRV-1')).rejects.toThrow(/Invalid department task list/);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  // 2–9, 11–12, 17–18, 25: Full connected grievance lifecycle refreshes from backend (no optimistic unlocks)
  it('creates plan, unlocks road task strictly after backend refresh, and refreshes freeze + history on HTTP 409 loop', async () => {
    let currentTasks = makeTasks('PENDING');
    const provider = makeMockProvider({
      listGrievanceTasks: vi.fn(async () => ({
        grievance_id: 'g-1',
        items: currentTasks,
        total: currentTasks.length,
        limit: 100,
        offset: 0,
        has_more: false,
      })),
      completeTask: vi.fn(async () => {
        currentTasks = makeTasks('COMPLETED');
        return currentTasks[0];
      }),
      transferTask: vi.fn(async (taskId: string) => {
        currentTasks = currentTasks.map((t) =>
          t.task_id === taskId
            ? { ...t, stored_status: 'ON_HOLD_DISPUTE', effective_status: 'ON_HOLD_DISPUTE', handoff_frozen: true }
            : t
        );
        return {
          transferred: false,
          loop_detected: true,
          already_frozen: false,
          task: currentTasks.find((t) => t.task_id === taskId)!,
          transfer_record: makeTransfers()[1],
          escalation: makeEscalations('OPEN')[0].escalation,
          message: 'Further ordinary transfers are blocked.',
        };
      }),
    });

    const caps = deriveTaskActorCapabilities({
      role: 'SUPERVISOR',
      actorId: 'district_admin',
      departmentId: null,
    });

    wrap(
      <ConnectedGrievanceTasksPanel
        grievanceIdOrRef="GRV-2026-100"
        grievanceStatus="IN_PROGRESS"
        provider={provider}
        capabilities={caps}
        departments={DEPTS}
        staffOwners={OWNERS}
      />
    );

    await waitFor(() =>
      expect(within(screen.getByTestId('task-card-t-roads')).getByText('Blocked')).toBeInTheDocument()
    );
    expect(within(screen.getByTestId('task-card-t-water')).getByText('Ready to start')).toBeInTheDocument();
    expect(within(screen.getByTestId('task-card-t-elec')).getByText('Ready to start')).toBeInTheDocument();
    expect(screen.getByTestId('closure-eligibility-banner')).toHaveTextContent(
      'Grievance must remain open (3)'
    );

    // Complete water -> backend refresh unlocks road repair to READY
    fireEvent.click(
      within(screen.getByTestId('task-card-t-water')).getByRole('button', { name: /Complete Task/i })
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Complete Task/i }));
    await waitFor(() =>
      expect(within(screen.getByTestId('task-card-t-roads')).getByText('Ready to start')).toBeInTheDocument()
    );
    expect(provider.listGrievanceTasks).toHaveBeenCalledTimes(2);
    // Parent grievance remains open (2 required tasks left)
    expect(screen.getByTestId('closure-eligibility-banner')).toHaveTextContent(
      'Grievance must remain open (2)'
    );

    // Loop detection on active task (t-elec) returns HTTP 409 result -> refreshes authoritative tasks AND transfer history
    fireEvent.click(
      within(screen.getByTestId('task-card-t-elec')).getByRole('button', { name: /Request Transfer/i })
    );
    const dlg = screen.getByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(/Destination department/i), { target: { value: 'D001' } });
    fireEvent.change(within(dlg).getByLabelText(/Transfer reason/i), { target: { value: 'Returning task unchanged.' } });
    fireEvent.click(within(dlg).getByRole('button', { name: /Request Transfer/i }));

    await waitFor(() => expect(screen.getByText(/Hand-off loop detected\./i)).toBeInTheDocument());
    expect(provider.listTaskTransfers).toHaveBeenCalledWith('t-elec');
    expect(within(screen.getByTestId('task-card-t-elec')).getByText('Transfers frozen')).toBeInTheDocument();
  });

  // 13–16: Escalation panel resolution waits for backend & enforces RBAC
  it('resolves escalation only after backend confirmation and hides controls when unauthorized', async () => {
    let escState: 'OPEN' | 'RESOLVED' = 'OPEN';
    const provider = makeMockProvider({
      listHandoffEscalations: vi.fn(async () => ({ items: makeEscalations(escState), total: 1 })),
      resolveHandoffEscalation: vi.fn(async () => {
        escState = 'RESOLVED';
        return {
          task: makeTasks()[0],
          escalation: makeEscalations('RESOLVED')[0].escalation,
          resolution_transfer: makeTransfers()[0],
        };
      }),
    });

    const { rerender } = wrap(
      <ConnectedHandoffEscalationsPanel
        provider={provider}
        canResolve={false}
        departments={DEPTS}
        staffOwners={OWNERS}
      />
    );
    await waitFor(() =>
      expect(screen.getByText(/collector_nanded \(District Collector\)/i)).toBeInTheDocument()
    );
    expect(screen.queryByRole('button', { name: /Resolve Dispute/i })).not.toBeInTheDocument();

    rerender(
      <ThemeProvider>
        <LanguageProvider>
          <ConnectedHandoffEscalationsPanel
            provider={provider}
            canResolve
            departments={DEPTS}
            staffOwners={OWNERS}
          />
        </LanguageProvider>
      </ThemeProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /Resolve Dispute/i }));
    const modal = screen.getByRole('dialog');
    fireEvent.change(within(modal).getByLabelText(/Resolution rationale/i), {
      target: { value: 'Confirmed Water Supply ownership after site inspection.' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: /Resolve Dispute/i }));
    await waitFor(() => expect(screen.getByText('RESOLVED')).toBeInTheDocument());
    expect(provider.resolveHandoffEscalation).toHaveBeenCalledTimes(1);
  });

  // 19–20: Privacy-safe citizen progress integration
  it('loads privacy-safe citizen progress without exposing internal disputes or staff IDs', async () => {
    const provider = makeMockProvider();
    wrap(
      <ConnectedCitizenTaskProgressSummary
        grievanceIdOrRef="GRV-2026-100"
        grievanceStatus="IN_PROGRESS"
        provider={provider}
      />
    );
    await waitFor(() => expect(screen.getByText(/1 \/ 3 tasks completed/i)).toBeInTheDocument());
    expect(screen.getByText('Waiting for earlier work')).toBeInTheDocument();
    expect(screen.queryByText(/st-water-1/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Transfer History/i)).not.toBeInTheDocument();
  });

  // 21 & 24: Account switch / logout clears data immediately + 403/500 safe error messages
  it('clears task data on STAFF_AUTH_CHANGED_EVENT and handles 401/403/429/500 safely', async () => {
    const provider = makeMockProvider();
    wrap(
      <ConnectedDepartmentTaskBoard
        provider={provider}
        departments={DEPTS}
        staffOwners={OWNERS}
      />
    );
    await waitFor(() =>
      expect(screen.getAllByText('Repair burst water pipeline').length).toBeGreaterThan(0)
    );

    act(() => {
      window.dispatchEvent(new CustomEvent(STAFF_AUTH_CHANGED_EVENT, { detail: null }));
    });
    await waitFor(() => expect(screen.getByText(/Access restricted/i)).toBeInTheDocument());
    expect(screen.queryByText('Repair burst water pipeline')).not.toBeInTheDocument();

    expect(formatSafeTaskApiError(new ApiError(401, 'Expired'))).toMatch(/sign in again/i);
    expect(formatSafeTaskApiError(new ApiError(429, 'Rate limit'))).toMatch(/Too many requests/i);
    expect(formatSafeTaskApiError(new ApiError(500, 'SQL traceback secret'))).not.toMatch(/SQL/i);
  });

  // 22: Stale request protection on rapid grievance switching
  it('ignores stale responses when grievanceIdOrRef changes before earlier request settles', async () => {
    let resolveOld!: (v: TaskListResponse) => void;
    const provider = makeMockProvider({
      listGrievanceTasks: vi.fn((ref: string) => {
        if (ref === 'GRV-OLD') {
          return new Promise<TaskListResponse>((resolve) => {
            resolveOld = resolve;
          });
        }
        return Promise.resolve({
          grievance_id: 'g-new',
          items: [{ ...makeTasks()[0], task_id: 't-new', title: 'Fresh grievance task' }],
          total: 1,
          limit: 100,
          offset: 0,
          has_more: false,
        });
      }),
    });

    const caps = deriveTaskActorCapabilities({ role: 'OFFICER', actorId: 'off1', departmentId: 'D002' });
    const { rerender } = wrap(
      <ConnectedGrievanceTasksPanel
        grievanceIdOrRef="GRV-OLD"
        provider={provider}
        capabilities={caps}
        departments={DEPTS}
        staffOwners={OWNERS}
      />
    );

    rerender(
      <ThemeProvider>
        <LanguageProvider>
          <ConnectedGrievanceTasksPanel
            grievanceIdOrRef="GRV-NEW"
            provider={provider}
            capabilities={caps}
            departments={DEPTS}
            staffOwners={OWNERS}
          />
        </LanguageProvider>
      </ThemeProvider>
    );

    await waitFor(() =>
      expect(screen.getAllByText('Fresh grievance task').length).toBeGreaterThan(0)
    );
    resolveOld({
      grievance_id: 'g-old',
      items: [{ ...makeTasks()[0], task_id: 't-old', title: 'Stale grievance task' }],
      total: 1,
      limit: 100,
      offset: 0,
      has_more: false,
    });
    await Promise.resolve();
    expect(screen.queryByText('Stale grievance task')).not.toBeInTheDocument();
  });

  // 26: Development preview makes ZERO live fetch() calls
  it('verifies Extension03PreviewHarness makes zero live fetch calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    wrap(<Extension03PreviewHarness />);
    expect(screen.getByText(/Synthetic Preview Data/i)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
