import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { setDevStaffPreviewActive } from '../services/apiClient';
import { CitizenTrackingPage } from '../pages/CitizenTrackingPage';
import { OfficerGrievanceDetailPage } from '../pages/officer/OfficerGrievanceDetailPage';
import { DepartmentDashboardPage } from '../pages/department/DepartmentDashboardPage';
import { AdminEscalationsPage } from '../pages/admin/AdminEscalationsPage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buildGrievance(overrides: Record<string, unknown> = {}) {
  return {
    grievance_id: 'gid-bp-1',
    public_reference: 'GRV-2026-BP001',
    citizen_session_display: 'cit-bp-1',
    original_text: 'Burst water pipe damaged road and streetlight.',
    normalised_text: 'Burst water pipe damaged road and streetlight.',
    ai_summary: 'Burst pipe impacting road and streetlight',
    language: 'en',
    category_id: 'C003',
    category_label: 'Water Supply — Burst pipeline',
    subcategory_label: 'Burst pipeline',
    department_id: 'D002',
    department_name: 'Water Supply',
    assignee_id: 'off_water',
    broad_location_taluka: 'Nanded',
    broad_location_locality: 'Taroda Naka',
    urgency: 'high',
    status: 'IN_PROGRESS',
    confidence: 0.94,
    sensitive: false,
    identity_hiding: false,
    policy_decision: 'AUTO_ELIGIBLE',
    policy_reason_codes: ['POLICY_CHECKS_PASSED'],
    auto_close_blocked: false,
    root_incident_id: null,
    created_at: '2026-12-30T08:00:00Z',
    due_at: '2027-01-02T08:00:00Z',
    original_due_at: '2027-01-02T08:00:00Z',
    resolved_at: null,
    resolution_note: null,
    escalation_level: 'DUTY_OFFICER',
    reopened_count: 0,
    human_intervention_required: false,
    disputes: [],
    escalation_events: [],
    status_history: [],
    audit_events: [],
    policy: {
      decision: 'AUTO_ELIGIBLE',
      reason_codes: ['POLICY_CHECKS_PASSED'],
      auto_close_blocked: false,
      human_review_required: false,
    },
    notifications: [],
    precedents: [],
    duplicate_candidates: [],
    sla_prediction: {
      predicted_risk: 0.35,
      risk_band: 'MEDIUM',
      predicted_resolution_hours: 24,
      due_at: '2027-01-02T08:00:00Z',
      remaining_hours: 48,
      drivers: ['Priority=high'],
      escalation_triggered: false,
      recommended_action: 'Monitor repair.',
    },
    ...overrides,
  };
}

function buildTasks(waterDone = false) {
  const base = '2026-12-30T09:00:00Z';
  return [
    {
      task_id: 't-water',
      grievance_id: 'gid-bp-1',
      plan_key: 'bp:water',
      title: 'Repair burst water pipe',
      description: 'Isolate valve and seal leak.',
      department_id: 'D002',
      owner_staff_id: 'st-water-1',
      deadline_at: '2026-12-31T17:00:00Z',
      stored_status: waterDone ? 'COMPLETED' : 'PENDING',
      effective_status: waterDone ? 'COMPLETED' : 'READY',
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: waterDone ? 1 : 0,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: [],
      unmet_prerequisite_ids: [],
      dependent_task_ids: ['t-roads'],
      completed_at: waterDone ? base : null,
      created_by_actor_id: 'district_admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
    {
      task_id: 't-elec',
      grievance_id: 'gid-bp-1',
      plan_key: 'bp:elec',
      title: 'Inspect streetlight pole',
      description: 'Check electrical safety.',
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
      grievance_id: 'gid-bp-1',
      plan_key: 'bp:roads',
      title: 'Repair damaged road surface',
      description: 'Wait for pipe repair first.',
      department_id: 'D001',
      owner_staff_id: 'st-roads-1',
      deadline_at: '2027-01-02T17:00:00Z',
      stored_status: 'PENDING',
      effective_status: waterDone ? 'READY' : 'BLOCKED',
      is_required: true,
      cancellation_approved_by_admin: false,
      progress_epoch: 0,
      work_evidence_count: 0,
      latest_milestone_type: null,
      latest_evidence_summary: null,
      latest_evidence_verified: false,
      handoff_frozen: false,
      prerequisite_task_ids: ['t-water'],
      unmet_prerequisite_ids: waterDone ? [] : ['t-water'],
      dependent_task_ids: [],
      completed_at: null,
      created_by_actor_id: 'district_admin',
      created_at: base,
      updated_at: base,
      version: 1,
    },
  ];
}

const DEPARTMENTS = [
  { department_id: 'D001', department_name: 'Roads & Works' },
  { department_id: 'D002', department_name: 'Water Supply' },
  { department_id: 'D004', department_name: 'Electricity' },
];

function wrap(ui: React.ReactElement, route: string) {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

describe('Extension 03 Phase 5B — Redesigned Dashboard Integrations', () => {
  beforeEach(() => {
    window.localStorage.setItem('mastermind_lang', 'en');
    window.sessionStorage.clear();
    setDevStaffPreviewActive(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('OfficerGrievanceDetailPage renders linked tasks, unlocks Road after Water completes, and locks resolution', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'tok-off-water');
    window.sessionStorage.setItem(
      'mastermind_role_meta_OFFICER',
      JSON.stringify({ role: 'OFFICER', actorId: 'off_water', departmentId: 'D002' })
    );

    let waterDone = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/departments')) return jsonResponse(DEPARTMENTS);
      if (url.includes('/api/department-tasks/tasks/t-water/complete') && init?.method === 'POST') {
        waterDone = true;
        return jsonResponse(buildTasks(true)[0]);
      }
      if (url.includes('/api/department-tasks/grievances/GRV-2026-BP001/tasks')) {
        return jsonResponse({
          grievance_id: 'gid-bp-1',
          items: buildTasks(waterDone),
          total: 3,
          limit: 100,
          offset: 0,
          has_more: false,
        });
      }
      if (url.includes('/api/grievances/GRV-2026-BP001')) {
        return jsonResponse(buildGrievance());
      }
      return jsonResponse({});
    });

    wrap(
      <Routes>
        <Route path="/officer/grievance-details/:id" element={<OfficerGrievanceDetailPage />} />
      </Routes>,
      '/officer/grievance-details/GRV-2026-BP001'
    );

    // Parallel ready + blocked road task shown
    await waitFor(() =>
      expect(within(screen.getByTestId('task-card-t-roads')).getByText('Blocked')).toBeInTheDocument()
    );
    expect(within(screen.getByTestId('task-card-t-water')).getByText('Ready to start')).toBeInTheDocument();
    expect(within(screen.getByTestId('task-card-t-elec')).getByText('Ready to start')).toBeInTheDocument();
    // Closure locked notice rendered inside action sidebar
    expect(screen.getByText(/Closure blocked: 3 required departmental task/i)).toBeInTheDocument();

    // Complete Water -> backend refresh unlocks Road to Ready to start
    fireEvent.click(
      within(screen.getByTestId('task-card-t-water')).getByRole('button', { name: /Complete Task/i })
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Complete Task/i }));
    await waitFor(() =>
      expect(within(screen.getByTestId('task-card-t-roads')).getByText('Ready to start')).toBeInTheDocument()
    );
    expect(screen.getByText(/Closure blocked: 2 required departmental task/i)).toBeInTheDocument();
  });

  it('DepartmentDashboardPage renders department task board in overview and read-only escalations in escalations tab', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'tok-sup-d2');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'sup_d002', departmentId: 'D002' })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/departments')) return jsonResponse(DEPARTMENTS);
      if (url.includes('/api/auth/staff')) return jsonResponse([]);
      if (url.includes('/api/department-tasks/my-tasks')) {
        return jsonResponse({
          grievance_id: null,
          items: [buildTasks(false)[0]],
          total: 1,
          limit: 50,
          offset: 0,
          has_more: false,
        });
      }
      if (url.includes('/api/department-tasks/handoff-escalations')) {
        return jsonResponse({
          items: [
            {
              escalation: {
                escalation_id: 'esc-dept-1',
                task_id: 't-water',
                grievance_id: 'gid-bp-1',
                cycle_path: ['D002', 'D001', 'D002'],
                progress_epoch_at_loop: 0,
                status: 'OPEN',
                assigned_senior_actor_id: 'collector_nanded (District Collector)',
                assignment_pending: false,
                resolution_decision: null,
                resolution_department_id: null,
                resolution_owner_staff_id: null,
                resolution_reason: null,
                resolved_by_actor_id: null,
                resolved_at: null,
                created_at: '2026-12-30T10:00:00Z',
              },
              task_title: 'Repair burst water pipe',
              current_department_id: 'D002',
              handoff_frozen: true,
              transfer_history: [],
            },
          ],
          total: 1,
        });
      }
      if (url.includes('/api/grievances')) return jsonResponse([buildGrievance()]);
      if (url.includes('/api/supervisor/dashboard')) {
        return jsonResponse({ workloads: [], escalations: [] });
      }
      if (url.includes('/api/audit-logs')) return jsonResponse([]);
      if (url.includes('/disputes')) return jsonResponse([]);
      return jsonResponse({});
    });

    const { unmount } = wrap(<DepartmentDashboardPage />, '/department/dashboard');
    await waitFor(() => expect(screen.getByText('Department Task Board')).toBeInTheDocument());
    expect(screen.getAllByText('Repair burst water pipe').length).toBeGreaterThan(0);
    unmount();

    // Dept supervisor sees Hand-off Escalations READ-ONLY (no Resolve Dispute button)
    wrap(<DepartmentDashboardPage />, '/department/dashboard?view=escalations');
    await waitFor(() => expect(screen.getByText('Hand-off Escalations')).toBeInTheDocument());
    expect(screen.getByText(/Hand-off loop detected\./i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resolve Dispute/i })).not.toBeInTheDocument();
  });

  it('AdminEscalationsPage exposes Resolve Dispute for DISTRICT_ADMIN and hides it for department supervisors', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'tok-admin');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'district_admin', departmentId: null })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/departments')) return jsonResponse(DEPARTMENTS);
      if (url.includes('/api/auth/staff')) return jsonResponse([]);
      if (url.includes('/api/department-tasks/handoff-escalations')) {
        return jsonResponse({
          items: [
            {
              escalation: {
                escalation_id: 'esc-adm-1',
                task_id: 't-water',
                grievance_id: 'gid-bp-1',
                cycle_path: ['D002', 'D001', 'D002'],
                progress_epoch_at_loop: 0,
                status: 'OPEN',
                assigned_senior_actor_id: null,
                assignment_pending: true,
                resolution_decision: null,
                resolution_department_id: null,
                resolution_owner_staff_id: null,
                resolution_reason: null,
                resolved_by_actor_id: null,
                resolved_at: null,
                created_at: '2026-12-30T10:00:00Z',
              },
              task_title: 'Repair burst water pipe',
              current_department_id: 'D001',
              handoff_frozen: true,
              transfer_history: [],
            },
          ],
          total: 1,
        });
      }
      if (url.includes('/api/supervisor/dashboard')) {
        return jsonResponse({ workloads: [], escalations: [] });
      }
      if (url.includes('/api/grievances')) return jsonResponse([buildGrievance()]);
      if (url.includes('/disputes')) return jsonResponse([]);
      return jsonResponse({});
    });

    const { unmount } = wrap(<AdminEscalationsPage />, '/admin/escalations');
    await waitFor(() => expect(screen.getByText('Hand-off Escalations')).toBeInTheDocument());
    expect(screen.getByText(/Assignment pending/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Resolve Dispute/i })).toBeInTheDocument();
    unmount();

    // Dept supervisor on AdminEscalationsPage does NOT see admin hand-off resolution controls
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'sup_d002', departmentId: 'D002' })
    );
    wrap(<AdminEscalationsPage />, '/admin/escalations');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Resolve Dispute/i })).not.toBeInTheDocument());
  });

  it('CitizenTrackingPage renders privacy-safe citizen progress alongside existing sections', async () => {
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-bp-1', sessionId: 'sess-bp-1', accessToken: 'tok-cit-1' })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/department-tasks/grievances/GRV-2026-BP001/citizen-progress')) {
        return jsonResponse({
          public_reference: 'GRV-2026-BP001',
          has_linked_tasks: true,
          total_task_count: 3,
          completed_task_count: 1,
          items: [
            {
              department_name: 'Water Supply',
              title: 'Repair burst water pipe',
              public_status: 'COMPLETED',
              is_required: true,
              updated_at: '2026-12-30T10:00:00Z',
            },
            {
              department_name: 'Electricity',
              title: 'Inspect streetlight pole',
              public_status: 'IN_PROGRESS',
              is_required: true,
              updated_at: '2026-12-30T10:00:00Z',
            },
            {
              department_name: 'Roads & Works',
              title: 'Repair damaged road surface',
              public_status: 'BLOCKED',
              is_required: true,
              updated_at: '2026-12-30T10:00:00Z',
            },
          ],
        });
      }
      if (url.includes('/api/grievances/GRV-2026-BP001')) {
        return jsonResponse(buildGrievance());
      }
      return jsonResponse({});
    });

    wrap(
      <Routes>
        <Route path="/citizen/track-grievance/:referenceId" element={<CitizenTrackingPage />} />
      </Routes>,
      '/citizen/track-grievance/GRV-2026-BP001'
    );

    await waitFor(() =>
      expect(screen.getByText('Work Progress Across Departments')).toBeInTheDocument()
    );
    expect(screen.getByText(/1 \/ 3 tasks completed/i)).toBeInTheDocument();
    expect(screen.getByText('Waiting for earlier work')).toBeInTheDocument();
    // Privacy: no staff IDs, transfer controls, or dispute resolution buttons
    expect(screen.queryByText(/st-water-1/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Request Transfer/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resolve Dispute/i })).not.toBeInTheDocument();
  });
});
