import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { CitizenTrackingPage } from '../pages/CitizenTrackingPage';
import { OfficerGrievanceDetailPage } from '../pages/officer/OfficerGrievanceDetailPage';
import { DepartmentDashboardPage } from '../pages/department/DepartmentDashboardPage';
import { AdminEscalationsPage } from '../pages/admin/AdminEscalationsPage';
import { HumanReviewDashboardPage } from '../pages/human-review/HumanReviewDashboardPage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buildBackendCase(overrides: Record<string, unknown> = {}) {
  return {
    grievance_id: 'gid-ext7-001',
    public_reference: 'GRV-2026-EXT701',
    citizen_session_display: 'cit-ext7-001',
    original_text: 'Drain cover missing on Main Road',
    normalised_text: 'Drain cover missing on Main Road',
    ai_summary: 'Open drain hazard near junction',
    language: 'en',
    category_id: 'C001',
    category_label: 'Roads — Potholes',
    subcategory_label: 'Potholes',
    department_id: 'D001',
    department_name: 'Public Works',
    assignee_id: 'off_d001 (Officer D1)',
    broad_location_taluka: 'Nanded',
    broad_location_locality: 'Main Road',
    urgency: 'high',
    status: 'RESOLVED',
    confidence: 0.94,
    sensitive: false,
    identity_hiding: false,
    policy_decision: 'AUTO_ELIGIBLE',
    policy_reason_codes: ['POLICY_CHECKS_PASSED'],
    auto_close_blocked: false,
    root_incident_id: null,
    created_at: '2026-12-01T10:00:00Z',
    due_at: '2026-12-06T10:00:00Z',
    original_due_at: '2026-12-06T10:00:00Z',
    resolved_at: '2026-12-03T12:00:00Z',
    resolution_note: 'Temporary grill installed.',
    escalation_level: 'DUTY_OFFICER',
    reopened_count: 0,
    human_intervention_required: false,
    disputes: [],
    escalation_events: [],
    status_history: [
      {
        id: 'sh-1',
        from_status: 'ASSIGNED',
        to_status: 'RESOLVED',
        actor_type: 'OFFICER',
        actor_id: 'off_d001',
        note: 'Temporary grill installed.',
        created_at: '2026-12-03T12:00:00Z',
      },
    ],
    notifications: [
      {
        notification_id: 'notif-1',
        grievance_id: 'gid-ext7-001',
        channel: 'SIMULATED_PORTAL_SINK',
        payload_redacted: '[SIMULATED | STATUS_CHANGED | TO:CITIZEN] Resolved',
        simulated_status: 'SIMULATED_DELIVERED',
        created_at: '2026-12-03T12:00:00Z',
        event_type: 'STATUS_CHANGED',
        recipient_role: 'CITIZEN',
        is_simulated: true,
      },
    ],
    precedents: [],
    duplicate_candidates: [],
    sla_prediction: {
      predicted_risk: 0.25,
      risk_band: 'LOW',
      predicted_resolution_hours: 18,
      due_at: '2026-12-06T10:00:00Z',
      remaining_hours: 48,
      drivers: ['Priority=high'],
      escalation_triggered: false,
      recommended_action: 'Resolved within SLA.',
    },
    ...overrides,
  };
}

function wrapPage(ui: React.ReactElement, initialPath = '/') {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

describe('Extension 07 Frontend Integration Across All Five Portals', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1-3. Citizen portal submits dispute with confirmation, preserves SIMULATED badges, and handles errors', async () => {
    window.sessionStorage.setItem('mastermind_citizen_token', 'tok-cit-1');
    const resolvedCase = buildBackendCase();
    const pendingDisputeCase = buildBackendCase({
      disputes: [
        {
          dispute_id: 'disp-1',
          grievance_id: 'gid-ext7-001',
          public_reference: 'GRV-2026-EXT701',
          dispute_reason: 'PROBLEM_RETURNED',
          explanation: 'Cover fell off again after two days.',
          evidence_reference: 'drain_gap.jpg',
          status: 'PENDING',
          created_at: '2026-12-04T09:00:00Z',
        },
      ],
      escalation_events: [
        {
          id: 'esc-ev-1',
          grievance_id: 'gid-ext7-001',
          trigger_id: 'sla_breach:1',
          trigger_type: 'SLA_DEADLINE_MISSED',
          from_level: 'DUTY_OFFICER',
          to_level: 'SUPERVISOR',
          from_status: 'ASSIGNED',
          to_status: 'ASSIGNED',
          assignment_pending: false,
          reason: 'Duty Officer missed SLA deadline.',
          actor_type: 'AI_SYSTEM',
          actor_id: 'sla_escalation_monitor',
          created_at: '2026-12-05T10:00:00Z',
        },
      ],
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/grievances/GRV-2026-EXT701/dispute') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        if (body.explanation.includes('forbidden')) {
          return jsonResponse({ detail: 'You are not authorized to dispute another citizen grievance.' }, 403);
        }
        return jsonResponse(pendingDisputeCase);
      }
      if (url.includes('/api/grievances/GRV-2026-EXT701')) {
        return jsonResponse(resolvedCase);
      }
      return jsonResponse({});
    });

    wrapPage(
      <Routes>
        <Route path="/citizen/track-grievance/:referenceId" element={<CitizenTrackingPage />} />
      </Routes>,
      '/citizen/track-grievance/GRV-2026-EXT701'
    );

    expect(await screen.findByText('GRV-2026-EXT701')).toBeInTheDocument();
    expect(screen.getByText('SIMULATED_PORTAL_SINK')).toBeInTheDocument();
    expect(screen.getByText('STATUS_CHANGED')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /dispute resolution/i }));
    fireEvent.change(screen.getByLabelText(/why does the issue remain unresolved/i), {
      target: { value: 'forbidden test error case' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /submit dispute request/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not authorized/i);

    fireEvent.change(screen.getByLabelText(/why does the issue remain unresolved/i), {
      target: { value: 'Cover fell off again after two days.' },
    });
    fireEvent.change(screen.getByLabelText(/supporting evidence reference/i), {
      target: { value: 'drain_gap.jpg' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit dispute request/i }));

    expect(await screen.findByText(/awaiting authorized review/i)).toBeInTheDocument();
    expect(screen.getByText('Dispute: PROBLEM RETURNED')).toBeInTheDocument();
    expect(screen.getByText('drain_gap.jpg')).toBeInTheDocument();
    expect(screen.getByText('SLA_DEADLINE_MISSED')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('4. Officer detail page displays escalation level, original deadline, and dispute review controls', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'tok-sup-d1');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'sup_d001', departmentId: 'D001' })
    );

    const pendingDispute = {
      dispute_id: 'disp-off-1',
      grievance_id: 'gid-ext7-001',
      public_reference: 'GRV-2026-EXT701',
      dispute_reason: 'PROBLEM_NOT_FIXED',
      explanation: 'Water still pooling at junction.',
      status: 'PENDING',
      created_at: '2026-12-04T08:00:00Z',
    };
    const caseWithPending = buildBackendCase({
      escalation_level: 'SUPERVISOR',
      reopened_count: 1,
      disputes: [pendingDispute],
    });
    const reopenedCase = buildBackendCase({
      status: 'ASSIGNED',
      escalation_level: 'SUPERVISOR',
      reopened_count: 2,
      disputes: [{ ...pendingDispute, status: 'APPROVED', review_decision_note: 'Verified.' }],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/disputes/disp-off-1/approve') && init?.method === 'POST') {
        return jsonResponse(reopenedCase);
      }
      if (url.includes('/api/grievances/GRV-2026-EXT701')) return jsonResponse(caseWithPending);
      if (url.includes('/api/departments')) return jsonResponse([]);
      if (url.includes('/api/grievances')) return jsonResponse([]);
      if (url.includes('/api/audit-logs')) return jsonResponse([]);
      return jsonResponse({});
    });

    wrapPage(
      <Routes>
        <Route path="/officer/grievance-details/:id" element={<OfficerGrievanceDetailPage />} />
      </Routes>,
      '/officer/grievance-details/GRV-2026-EXT701'
    );

    expect(await screen.findByText('Pending Citizen Resolution Dispute Review')).toBeInTheDocument();
    expect(screen.getAllByText('SUPERVISOR').length).toBeGreaterThan(0);
    expect(screen.getByText('Original SLA Deadline:')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/enter verification outcome/i), {
      target: { value: 'Verified on site.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /approve & reopen/i }));

    expect(await screen.findByText('APPROVED')).toBeInTheDocument();
    expect(screen.getByText(/Verified\./i)).toBeInTheDocument();
  });

  it('5. Department Supervisor sees department-scoped overview and pending disputes', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'tok-sup-d1');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'sup_d001', departmentId: 'D001' })
    );

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/department/escalations/overview')) {
        return jsonResponse({
          reopened_count: 2,
          active_escalations_count: 1,
          duty_officer_pending: 3,
          supervisor_pending: 1,
          senior_officer_pending: 0,
          human_intervention_required_count: 0,
          overdue_count: 1,
          pending_disputes_count: 1,
          recent_escalation_events: [],
        });
      }
      if (url.includes('/api/disputes')) {
        return jsonResponse([
          {
            dispute_id: 'disp-d1',
            grievance_id: 'gid-1',
            public_reference: 'GRV-2026-DEPT01',
            department_id: 'D001',
            dispute_reason: 'PROBLEM_RETURNED',
            explanation: 'Pipe leaking again.',
            status: 'PENDING',
            created_at: '2026-12-04T09:00:00Z',
          },
        ]);
      }
      if (url.includes('/api/dashboard/sla-risk')) {
        return jsonResponse({ workloads: [], escalations: [], incidents: [] });
      }
      if (url.includes('/api/grievances')) return jsonResponse([]);
      if (url.includes('/api/departments')) {
        return jsonResponse([{ department_id: 'D001', department_name: 'Public Works' }]);
      }
      if (url.includes('/api/grievances')) return jsonResponse([]);
      if (url.includes('/api/audit-logs')) return jsonResponse([]);
      return jsonResponse({});
    });

    wrapPage(<DepartmentDashboardPage />, '/department/dashboard?view=escalations');

    expect(await screen.findByText('Department Escalation Levels & Reopened Cases')).toBeInTheDocument();
    expect(screen.getByText('GRV-2026-DEPT01')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes('/api/department/escalations/overview?department_id=D001'))
    ).toBe(true);
  });

  it('6. Admin Escalations renders district overview without Simulated Clock controls', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'tok-admin');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'collector_admin', departmentId: null })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/admin/escalations/overview')) {
        return jsonResponse({
          reopened_count: 3,
          active_escalations_count: 4,
          duty_officer_pending: 5,
          supervisor_pending: 2,
          senior_officer_pending: 1,
          human_intervention_required_count: 1,
          overdue_count: 2,
          pending_disputes_count: 1,
          recent_escalation_events: [
            {
              id: 'ev-admin-1',
              grievance_id: 'gid-a1',
              public_reference: 'GRV-2026-ADM1',
              trigger_id: 'sla_breach:gid-a1',
              trigger_type: 'SLA_DEADLINE_MISSED',
              from_level: 'SUPERVISOR',
              to_level: 'SENIOR_OFFICER',
              from_status: 'ASSIGNED',
              to_status: 'ASSIGNED',
              assignment_pending: false,
              reason: 'Supervisor missed deadline.',
              actor_type: 'AI_SYSTEM',
              actor_id: 'sla_escalation_monitor',
              created_at: '2026-12-05T10:00:00Z',
            },
          ],
        });
      }
      if (url.includes('/api/disputes')) return jsonResponse([]);
      if (url.includes('/api/dashboard/sla-risk')) {
        return jsonResponse({ workloads: [], escalations: [], incidents: [] });
      }
      if (url.includes('/api/grievances')) return jsonResponse([]);
      return jsonResponse({});
    });

    wrapPage(<AdminEscalationsPage />, '/admin/escalations');

    expect(await screen.findByText('Post-Deadline Escalation Hierarchy & Reopened Cases')).toBeInTheDocument();
    expect(screen.getByText('Recent 3-Level Escalation Progression Events')).toBeInTheDocument();
    expect(screen.getByText('Supervisor missed deadline.')).toBeInTheDocument();
    expect(screen.queryByText(/simulated clock/i)).not.toBeInTheDocument();
  });

  it('7. Human Reviewer Portal highlights dispute and senior-SLA intervention tasks', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_HUMAN_REVIEWER', 'tok-rev');
    window.sessionStorage.setItem(
      'mastermind_role_meta_HUMAN_REVIEWER',
      JSON.stringify({ role: 'HUMAN_REVIEWER', actorId: 'reviewer_01', departmentId: null })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/reviews')) {
        return jsonResponse([
          {
            review_id: 'rev-ext7-1',
            grievance_id: 'gid-ext7-001',
            public_reference: 'GRV-2026-EXT701',
            reason_codes: ['SENIOR_OFFICER_SLA_MISSED', 'HUMAN_INTERVENTION_REQUIRED'],
            sensitive: false,
            identity_hiding: false,
            auto_close_blocked: false,
            masked_complainant_label: 'cit-1',
            decision: 'PENDING',
            reviewer_id: null,
            reason: null,
            reviewed_at: null,
            created_at: '2026-12-06T09:00:00Z',
          },
        ]);
      }
      if (url.includes('/api/grievances')) return jsonResponse([]);
      if (url.includes('/api/audit-logs')) return jsonResponse([]);
      return jsonResponse({});
    });

    wrapPage(<HumanReviewDashboardPage />, '/human-review/dashboard');

    expect(await screen.findByText('Dispute / Escalation Intervention')).toBeInTheDocument();
    expect(screen.getByText(/Senior officer SLA missed/i)).toBeInTheDocument();
  });
});
