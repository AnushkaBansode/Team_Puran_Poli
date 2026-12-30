import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';

function renderAt(initialRoute: string) {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <AppRoutes />
    </MemoryRouter>
  );
}

const originalFetch = globalThis.fetch;

describe('MasterMind AI Five Role-Based Government Portals', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('redirects signed-in OFFICER away from /admin/dashboard to /officer/dashboard and renders 404 on unknown routes', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'jwt-officer');
    window.sessionStorage.setItem(
      'mastermind_role_meta_OFFICER',
      JSON.stringify({ role: 'OFFICER', actorId: 'officer_nanded', departmentId: 'D001' })
    );

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/health')) {
        return new Response(
          JSON.stringify({ status: 'ok', auth_mode: 'production', database_dialect: 'postgresql' }),
          { status: 200 }
        );
      }
      if (url.startsWith('http://127.0.0.1:8000/api/grievances')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    }) as unknown as typeof fetch;

    const unauthView = renderAt('/admin/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Officer Workbench/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/officer_nanded/i)).toBeInTheDocument();
    unauthView.unmount();

    renderAt('/some-nonexistent-portal-route');
    expect(screen.getByText('404')).toBeInTheDocument();
    expect(screen.getByText(/portal route not found/i)).toBeInTheDocument();
  });

  it('renders Citizen Dashboard and History scoped to citizen session with honest attachment/feedback notices', async () => {
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-1', sessionId: 'sess-cit-1', accessToken: 'cit-jwt' })
    );
    window.sessionStorage.setItem(
      'mastermind_citizen_refs_sess-cit-1',
      JSON.stringify(['GRV-2026-CIT1'])
    );

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', auth_mode: 'development' }), { status: 200 });
      }
      if (url.includes('/api/notifications')) {
        return new Response(
          JSON.stringify([
            {
              notification_id: 'n-1',
              grievance_id: 'grv-cit-1',
              public_reference: 'GRV-2026-CIT1',
              channel: 'SIMULATED_PORTAL_SINK',
              payload_redacted: '[SIMULATED] Grievance registered for Nanded South.',
              simulated_status: 'SIMULATED_DELIVERED',
              created_at: '2026-12-12T09:00:00Z',
              is_simulated: true,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/grievances/GRV-2026-CIT1')) {
        return new Response(
          JSON.stringify({
            grievance_id: 'grv-cit-1',
            public_reference: 'GRV-2026-CIT1',
            citizen_session_display: 'sess-cit-1',
            original_text: 'Streetlights out near Degloor Naka.',
            normalised_text: 'Streetlights out near Degloor Naka.',
            ai_summary: 'Streetlight outage in Degloor Naka.',
            language: 'en',
            category_id: 'C003',
            category_label: 'Street Lighting',
            department_id: 'D003',
            department_name: 'Electrical & Streetlight Division',
            broad_location_taluka: 'Nanded',
            broad_location_locality: 'Degloor Naka',
            urgency: 'medium',
            status: 'ASSIGNED',
            confidence: 0.92,
            sensitive: false,
            identity_hiding: false,
            policy_decision: 'AUTO_ELIGIBLE',
            policy_reason_codes: ['POLICY_PASSED'],
            auto_close_blocked: false,
            root_incident_id: null,
            created_at: '2026-12-12T09:00:00Z',
            due_at: '2026-12-15T09:00:00Z',
            resolved_at: null,
            status_history: [],
            notifications: [],
            precedents: [],
            duplicate_candidates: [],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    const dashView = renderAt('/citizen/dashboard');
    await waitFor(() => {
      expect(screen.getAllByText('GRV-2026-CIT1').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByRole('heading', { name: /Welcome to Your Citizen Portal/i })).toBeInTheDocument();
    expect(screen.queryByText(/Live API Connected|Backend Preview/i)).not.toBeInTheDocument();
    expect(screen.getByText(/satisfaction ratings and formal appeal submission endpoints are not configured/i)).toBeInTheDocument();
    dashView.unmount();

    const intakeView = renderAt('/citizen/register-grievance');
    expect(screen.getByText(/Original Issue Photograph \(BEFORE Evidence\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Select Photo/i })).toBeInTheDocument();
    intakeView.unmount();

    vi.stubEnv('VITE_DEMO_PREVIEW_MODE', 'false');
    const trackEmptyView = renderAt('/citizen/track-grievance');
    expect(screen.getByText(/Ready to Look Up Your Grievance/i)).toBeInTheDocument();
    trackEmptyView.unmount();
    vi.unstubAllEnvs();

    renderAt('/citizen/grievance-history');
    await waitFor(() => {
      expect(screen.getAllByText('Street Lighting').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getAllByRole('link', { name: /View Details/i }).length).toBeGreaterThanOrEqual(1);
  });

  it('hydrates Officer 12-section detail (precedents + duplicate_candidates) and avoids redundant PATCH /assign when department is unchanged', async () => {
    const calledUrls: string[] = [];
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'jwt-officer');
    window.sessionStorage.setItem(
      'mastermind_role_meta_OFFICER',
      JSON.stringify({ role: 'OFFICER', actorId: 'off-1', departmentId: 'D002' })
    );

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      calledUrls.push(url);
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', auth_mode: 'development' }), { status: 200 });
      }
      if (url.endsWith('/api/auth/token')) {
        return new Response(
          JSON.stringify({ access_token: 'jwt-officer', actor_type: 'OFFICER', actor_id: 'off-1' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/departments')) {
        return new Response(
          JSON.stringify([{ department_id: 'D002', department_name: 'Water Supply Department' }]),
          { status: 200 }
        );
      }
      if (url.includes('/api/audit-logs')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/grievances/GRV-2026-DET1')) {
        return new Response(
          JSON.stringify({
            grievance_id: 'grv-det-1',
            public_reference: 'GRV-2026-DET1',
            citizen_session_display: 'sess-9',
            original_text: 'Pipeline leak at Taroda Naka.',
            normalised_text: 'Pipeline leak at Taroda Naka.',
            ai_summary: 'Pipeline leakage reported at Taroda Naka.',
            language: 'en',
            category_id: 'C002',
            category_label: 'Water Supply',
            department_id: 'D002',
            department_name: 'Water Supply Department',
            assignee_id: 'officer_water_01',
            broad_location_taluka: 'Nanded',
            broad_location_locality: 'Taroda Naka',
            urgency: 'high',
            status: 'ASSIGNED',
            confidence: 0.94,
            sensitive: false,
            identity_hiding: false,
            policy_decision: 'AUTO_ELIGIBLE',
            policy_reason_codes: ['POLICY_PASSED'],
            auto_close_blocked: false,
            root_incident_id: 'INC-2026-99',
            created_at: '2026-12-12T08:00:00Z',
            due_at: '2026-12-14T08:00:00Z',
            resolved_at: null,
            status_history: [
              {
                to_status: 'ASSIGNED',
                actor_type: 'AI_SYSTEM',
                actor_id: 'action_agent',
                note: 'Routed to Water Supply Department',
                created_at: '2026-12-12T08:01:00Z',
              },
            ],
            notifications: [],
            precedents: [
              {
                historical_case_id: 'HIST-901',
                similarity_score: 0.87,
                matched_excerpt: 'Main line joint leak near Taroda.',
                resolution_summary: 'Valve gasket replaced in 18 hours.',
                outcome_status: 'RESOLVED',
                advisory_only: true,
              },
            ],
            duplicate_candidates: [
              {
                grievance_id: 'grv-det-0',
                public_reference: 'GRV-2026-DUP0',
                similarity_score: 0.88,
                locality_match: true,
                time_window_match: true,
                combined_score: 0.9,
                root_incident_id: 'INC-2026-99',
                explanation: 'Matching Taroda Naka water disruption.',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/incidents/INC-2026-99')) {
        return new Response(
          JSON.stringify({
            incident_id: 'INC-2026-99',
            incident_title: 'Taroda Naka Pipeline Burst',
            broad_location_taluka: 'Nanded',
            broad_location_locality: 'Taroda Naka',
            status: 'ACTIVE',
            first_seen_at: '2026-12-12T08:00:00Z',
            last_seen_at: '2026-12-12T09:00:00Z',
            linked_references: ['GRV-2026-DET1', 'GRV-2026-DUP0'],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/grievances/grv-det-1/status')) {
        return new Response(
          JSON.stringify({
            grievance_id: 'grv-det-1',
            public_reference: 'GRV-2026-DET1',
            citizen_session_display: 'sess-9',
            original_text: 'Pipeline leak at Taroda Naka.',
            normalised_text: 'Pipeline leak at Taroda Naka.',
            ai_summary: 'Pipeline leakage reported at Taroda Naka.',
            language: 'en',
            category_id: 'C002',
            category_label: 'Water Supply',
            department_id: 'D002',
            department_name: 'Water Supply Department',
            broad_location_taluka: 'Nanded',
            broad_location_locality: 'Taroda Naka',
            urgency: 'high',
            status: 'IN_PROGRESS',
            confidence: 0.94,
            sensitive: false,
            identity_hiding: false,
            policy_decision: 'AUTO_ELIGIBLE',
            policy_reason_codes: ['POLICY_PASSED'],
            auto_close_blocked: false,
            root_incident_id: null,
            created_at: '2026-12-12T08:00:00Z',
            due_at: '2026-12-14T08:00:00Z',
            resolved_at: null,
            status_history: [],
            notifications: [],
            precedents: [],
            duplicate_candidates: [],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    renderAt('/officer/grievance-details/GRV-2026-DET1');
    await waitFor(() => {
      expect(screen.getByText('HIST-901')).toBeInTheDocument();
    });
    expect(screen.getByText('GRV-2026-DUP0')).toBeInTheDocument();
    expect(screen.getByText('Taroda Naka Pipeline Burst')).toBeInTheDocument();
    expect(screen.getByText(/A\. Grievance Information & Description/i)).toBeInTheDocument();
    expect(screen.getByText(/B\. Citizen & Privacy Scope/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Accept & Start Investigation/i })).toBeInTheDocument();
    expect(screen.queryByText(/Department Routing/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Live API Connected|Backend Preview/i)).not.toBeInTheDocument();

    fireEvent.change(
      screen.getByPlaceholderText(/document inspection findings/i),
      { target: { value: 'Crew dispatched to inspect Taroda valve.' } }
    );
    fireEvent.click(screen.getByRole('button', { name: /record official update/i }));

    await waitFor(() => {
      expect(screen.getByText(/GRV-2026-DET1 → IN_PROGRESS/i)).toBeInTheDocument();
    });
    expect(calledUrls.some((u) => u.endsWith('/assign'))).toBe(false);
  });

  it('renders Department, Human Review post-approval, and Admin Collector sub-routes cleanly with Marathi localization', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-staff');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'sup-1' })
    );
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', auth_mode: 'development' }), { status: 200 });
      }
      if (url.includes('/api/health/ready')) {
        return new Response(
          JSON.stringify({
            status: 'ready',
            auth_mode: 'development',
            timestamp: '2026-12-12T10:00:00Z',
            checks: {
              database: { status: 'ready', dialect: 'postgresql', postgres_configured: true },
              master_data: { status: 'ready', categories_count: 30, departments_count: 20 },
              checkpointer: { status: 'ready', persistent_postgres: true },
              sla_model: { status: 'ready', model_version: 'v1' },
              rag_vector_store: { status: 'ready', indexed_vectors: 800 },
              sla_scheduler: { enabled: true, runs: 2, errors: 0 },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/auth/token')) {
        return new Response(
          JSON.stringify({ access_token: 'jwt-staff', actor_type: 'SUPERVISOR', actor_id: 'sup-1' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/departments')) {
        return new Response(
          JSON.stringify([
            {
              department_id: 'D001',
              department_name: 'Public Works Department',
              service_scope: 'Roads & Drains',
              jurisdiction_type: 'District',
              jurisdiction_mapping: 'All Talukas',
              contact_channel: 'SIMULATED_PORTAL',
              mock_webhook_id: 'wh-1',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/categories')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/dashboard/sla-risk')) {
        return new Response(
          JSON.stringify({
            workloads: [
              {
                department_id: 'D001',
                department_name: 'Public Works Department',
                open_cases: 4,
                at_risk_cases: 1,
                overdue_cases: 0,
                human_review_cases: 1,
              },
            ],
            escalations: [],
            incidents: [],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/grievances')) {
        return new Response(
          JSON.stringify([
            {
              grievance_id: 'grv-dept-1',
              public_reference: 'GRV-2026-DEPT1',
              category_label: 'Roads',
              department_id: 'D001',
              department_name: 'Public Works Department',
              assignee_id: 'officer_kinwat_01',
              broad_location_taluka: 'Kinwat',
              broad_location_locality: 'Main Bazar',
              urgency: 'medium',
              status: 'ASSIGNED',
              confidence: 0.9,
              sensitive: false,
              identity_hiding: false,
              policy_decision: 'AUTO_ELIGIBLE',
              policy_reason_codes: [],
              auto_close_blocked: false,
              created_at: '2026-12-12T08:00:00Z',
              status_history: [],
              notifications: [],
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/reviews')) {
        return new Response(
          JSON.stringify([
            {
              review_id: 'rev-approved-1',
              grievance_id: 'grv-dept-1',
              public_reference: 'GRV-2026-DEPT1',
              reason_codes: ['SENSITIVE_CATEGORY'],
              sensitive: true,
              identity_hiding: true,
              auto_close_blocked: true,
              masked_complainant_label: 'Identity Masked (Policy Protected)',
              decision: 'APPROVED',
              reviewed_at: '2026-12-12T09:00:00Z',
              created_at: '2026-12-12T08:00:00Z',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify([
            {
              event_id: 'aud-99',
              actor_type: 'SUPERVISOR',
              actor_id: 'sup-1',
              agent_name: null,
              model_version: null,
              action: 'POLICY_VALIDATED',
              entity_type: 'grievance',
              entity_id: 'grv-dept-1',
              confidence: 0.9,
              reasoning_summary: 'Validated policy trace.',
              policy_rule: 'BR-01',
              timestamp: '2026-12-12T08:01:00Z',
              result: 'SUCCESS',
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    const deptView = renderAt('/department/officer-performance');
    await waitFor(() => {
      expect(screen.getByText('officer_kinwat_01')).toBeInTheDocument();
    });
    expect(screen.getByText(/individual officer hr rosters and efficiency scores are not invented/i)).toBeInTheDocument();
    deptView.unmount();

    const hrView = renderAt('/human-review/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /resolve approved case/i })).toBeInTheDocument();
    });
    hrView.unmount();

    const adminView = renderAt('/admin/audit-logs');
    await waitFor(() => {
      expect(screen.getByText('POLICY_VALIDATED')).toBeInTheDocument();
    });

    // Verify Marathi switching works inside new portal shell
    fireEvent.change(screen.getByLabelText(/language/i), { target: { value: 'mr' } });
    expect(screen.getByRole('heading', { name: /प्रणाली ऑडिट तपासणी/i })).toBeInTheDocument();
    adminView.unmount();

    renderAt('/admin/departments');
    await waitFor(() => {
      expect(screen.getByText('Roads & Drains')).toBeInTheDocument();
    });
  });

  it('renders redesigned Department Supervisor Portal views cleanly with real assignment, escalation ack, audit, and advisory AI analytics', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-sup-d001');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({
        role: 'SUPERVISOR',
        staff_tier: 'DEPARTMENT_SUPERVISOR',
        actorId: 'dept_sup_d001',
        departmentId: 'D001',
      })
    );
    const apiCalls: Array<{ url: string; method: string; body?: string }> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      apiCalls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.endsWith('/api/auth/mode')) {
        return new Response(
          JSON.stringify({ auth_required: false, default_actor_type: 'SUPERVISOR' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/departments')) {
        return new Response(
          JSON.stringify([
            {
              department_id: 'D001',
              department_name: 'Public Works Department',
              service_scope: 'Roads & Drains',
              jurisdiction_type: 'municipal',
              jurisdiction_mapping: 'Nanded',
              contact_channel: 'email',
              mock_webhook_id: 'wh_d001',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/categories')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/dashboard/sla-risk')) {
        return new Response(
          JSON.stringify({
            workloads: [
              {
                department_id: 'D001',
                department_name: 'Public Works Department',
                open_cases: 2,
                at_risk_cases: 1,
                overdue_cases: 1,
                human_review_cases: 0,
              },
            ],
            escalations: [
              {
                escalation_id: 'esc-d001-1',
                grievance_id: 'grv-dept-1',
                public_reference: 'GRV-2026-DEPT1',
                department_name: 'Public Works Department',
                risk_band: 'HIGH',
                predicted_risk: 0.82,
                remaining_hours: 3.5,
                due_at: '2026-12-30T10:00:00Z',
                drivers: ['Approaching 72h threshold'],
                recommended_action: 'Reassign priority field crew immediately',
                created_at: '2026-12-29T08:00:00Z',
                acknowledged: false,
              },
            ],
            incidents: [
              {
                root_incident_id: 'INC-2026-D001',
                title: 'Main road drainage block near Vazirabad',
                locality: 'Vazirabad',
                linked_references: ['GRV-2026-DEPT1'],
                first_seen_at: '2026-12-28T08:00:00Z',
                last_seen_at: '2026-12-29T08:00:00Z',
                status: 'OPEN',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/grievances/') && url.endsWith('/assign') && method === 'PATCH') {
        return new Response(
          JSON.stringify({
            grievance_id: 'grv-dept-1',
            public_reference: 'GRV-2026-DEPT1',
            department_id: 'D001',
            department_name: 'Public Works Department',
            assignee_id: 'officer_kinwat_02',
            status: 'ASSIGNED',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dashboard/sla-risk/esc-d001-1/acknowledge') && method === 'POST') {
        return new Response(JSON.stringify({ acknowledged: true }), { status: 200 });
      }
      if (url.includes('/api/grievances')) {
        return new Response(
          JSON.stringify([
            {
              grievance_id: 'grv-dept-1',
              public_reference: 'GRV-2026-DEPT1',
              category_label: 'Roads',
              department_id: 'D001',
              department_name: 'Public Works Department',
              assignee_id: null,
              broad_location_taluka: 'Kinwat',
              broad_location_locality: 'Main Bazar',
              urgency: 'high',
              status: 'TRIAGED',
              confidence: 0.9,
              sensitive: false,
              identity_hiding: false,
              policy_decision: 'AUTO_ELIGIBLE',
              policy_reason_codes: [],
              auto_close_blocked: false,
              created_at: '2026-12-28T08:00:00Z',
              updated_at: '2026-12-29T07:00:00Z',
              root_incident_id: 'INC-2026-D001',
              duplicate_candidates: [],
              sla_prediction: {
                predicted_risk: 0.82,
                risk_band: 'HIGH',
                remaining_hours: 3.5,
                due_at: '2026-12-30T10:00:00Z',
                drivers: ['High queue volume'],
                recommended_action: 'Dispatch road crew',
                explanation: ['High queue volume'],
                model_used: 'logistic_v1',
              },
              status_history: [],
              notifications: [],
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify([
            {
              event_id: 'aud-dept-1',
              entity_type: 'grievance',
              entity_id: 'grv-dept-1',
              action: 'GRIEVANCE_ASSIGNED',
              actor_type: 'SUPERVISOR',
              actor_id: 'dept_sup_d001',
              reasoning_summary: 'Assigned to field team',
              timestamp: '2026-12-29T09:00:00Z',
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    // 1. Overview & sidebar items
    const overview = renderAt('/department/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /department operations console/i })).toBeInTheDocument();
    });
    expect(screen.getAllByRole('link', { name: /department grievances/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /officer management/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /assign \/ reassign/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /sla monitoring/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /escalations/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /department analytics/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /audit & activity/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Backend API Connected/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Reassign priority field crew immediately/i)).toBeInTheDocument();
    overview.unmount();

    // 2. Assignment & Reassignment via PATCH /api/grievances/{id}/assign
    const assignView = renderAt('/department/dashboard?view=assign');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /assign or reassign department grievance/i })).toBeInTheDocument();
    });
    const deptSelect = document.getElementById('assign-dept-select') as HTMLSelectElement | null;
    expect(deptSelect?.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/eligible officer/i), {
      target: { value: 'officer_kinwat_02' },
    });
    fireEvent.change(screen.getByLabelText(/assignment reason/i), {
      target: { value: 'Rebalancing Kinwat priority ward backlog' },
    });
    fireEvent.click(screen.getByRole('button', { name: /confirm assignment change/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^confirm$/i }));
    await waitFor(() => {
      expect(apiCalls.some((c) => c.method === 'PATCH' && c.url.endsWith('/assign'))).toBe(true);
    });
    assignView.unmount();

    // 3. Escalations view & Acknowledge action
    const escView = renderAt('/department/dashboard?view=escalations');
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /proactive pre-deadline sla escalation alerts/i })
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /acknowledge alert/i }));
    await waitFor(() => {
      expect(apiCalls.some((c) => c.method === 'POST' && c.url.includes('/acknowledge'))).toBe(true);
    });
    escView.unmount();

    // 4. Audit & Activity view
    const auditView = renderAt('/department/dashboard?view=audit');
    await waitFor(() => {
      expect(screen.getByText('GRIEVANCE_ASSIGNED')).toBeInTheDocument();
    });
    auditView.unmount();

    // 5. Department Analytics view (charts + advisory AI intelligence)
    const analyticsView = renderAt('/department/department-analytics');
    await waitFor(() => {
      expect(screen.getByText(/High-Risk SLA Breach Predictions/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Dispatch road crew/i)).toBeInTheDocument();
    expect(screen.getByText(/Cluster INC-2026-D001/i)).toBeInTheDocument();
    analyticsView.unmount();
  });

  it('renders redesigned Administrator / Collector Portal command centre views, assignment oversight, SLA sweep/ack, and user verification', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-collector');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({
        role: 'SUPERVISOR',
        staff_tier: 'DISTRICT_ADMIN',
        actorId: 'collector_nanded',
        departmentId: null,
      })
    );
    const apiCalls: Array<{ url: string; method: string }> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      apiCalls.push({ url, method });

      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', auth_mode: 'production' }), { status: 200 });
      }
      if (url.includes('/api/health/ready')) {
        return new Response(
          JSON.stringify({
            status: 'ready',
            checks: {
              database: { status: 'ready', dialect: 'postgresql' },
              master_data: { status: 'ready', categories_count: 20, departments_count: 10 },
              checkpointer: { status: 'ready' },
              rag_vector_store: { status: 'ready', indexed_vectors: 800 },
              sla_model: { status: 'ready', model_version: 'v1' },
              sla_scheduler: { enabled: true, runs: 3, errors: 0 },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/departments')) {
        return new Response(
          JSON.stringify([
            {
              department_id: 'D001',
              department_name: 'Public Works Department',
              service_scope: 'Roads & Drains',
              jurisdiction_type: 'District',
              jurisdiction_mapping: 'All Talukas',
              contact_channel: 'email',
              mock_webhook_id: 'wh_1',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/categories')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/auth/staff')) {
        return new Response(
          JSON.stringify([
            {
              staff_id: 'st-1',
              username: 'officer_kinwat_01',
              full_name: 'Officer Kinwat',
              role: 'OFFICER',
              staff_tier: 'DEPARTMENT_OFFICER',
              department_id: 'D001',
              is_active: true,
              provisioned_by: 'collector_nanded',
              created_at: '2026-12-20T09:00:00Z',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/auth/citizens/cit-acc-9/verify') && method === 'POST') {
        return new Response(
          JSON.stringify({
            account_id: 'cit-acc-9',
            actor_id: 'cit_9',
            is_verified: true,
            verification_status: 'VERIFIED',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/dashboard/sla-risk/sweep') && method === 'POST') {
        return new Response(
          JSON.stringify({
            scanned_count: 5,
            warning_count: 1,
            escalated_count: 1,
            new_escalations_created: 1,
            overdue_count: 0,
            errors_count: 0,
            completed_at: '2026-12-29T18:00:00Z',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/dashboard/sla-risk')) {
        return new Response(
          JSON.stringify({
            workloads: [
              {
                department_id: 'D001',
                department_name: 'Public Works Department',
                open_cases: 3,
                at_risk_cases: 1,
                overdue_cases: 1,
                human_review_cases: 0,
              },
            ],
            escalations: [
              {
                escalation_id: 'esc-adm-1',
                grievance_id: 'grv-adm-1',
                public_reference: 'GRV-2026-ADM1',
                department_name: 'Public Works Department',
                risk_band: 'CRITICAL',
                predicted_risk: 0.91,
                remaining_hours: 1.5,
                due_at: '2026-12-30T08:00:00Z',
                drivers: ['Critical backlog'],
                recommended_action: 'Escalate to PWD Executive Engineer',
                created_at: '2026-12-29T08:00:00Z',
                acknowledged: false,
              },
            ],
            incidents: [],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dashboard/sla-risk/esc-adm-1/acknowledge') && method === 'POST') {
        return new Response(JSON.stringify({ acknowledged: true }), { status: 200 });
      }
      if (url.includes('/api/grievances/') && url.endsWith('/assign') && method === 'PATCH') {
        return new Response(
          JSON.stringify({
            grievance_id: 'grv-adm-1',
            public_reference: 'GRV-2026-ADM1',
            department_id: 'D001',
            department_name: 'Public Works Department',
            assignee_id: 'officer_kinwat_01',
            status: 'ASSIGNED',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/grievances')) {
        return new Response(
          JSON.stringify([
            {
              grievance_id: 'grv-adm-1',
              public_reference: 'GRV-2026-ADM1',
              complainant_display: 'Citizen (Nanded)',
              category_label: 'Roads',
              department_id: 'D001',
              department_name: 'Public Works Department',
              assignee_id: null,
              broad_location_taluka: 'Nanded',
              broad_location_locality: 'Vazirabad',
              urgency: 'high',
              status: 'TRIAGED',
              confidence: 0.92,
              sensitive: false,
              identity_hiding: false,
              created_at: '2026-12-28T08:00:00Z',
              due_at: '2026-12-30T08:00:00Z',
              root_incident_id: null,
              duplicate_candidates: [],
              explainability: {
                category_reason: 'Road damage detected',
                department_reason: 'PWD jurisdiction',
                sensitivity_reason: 'Standard civic issue',
                duplicate_reason: 'No duplicate',
                priority_sla_reason: 'High arterial traffic corridor',
                confidence: 0.92,
                supporting_evidence: [],
              },
              sla_prediction: {
                predicted_risk: 0.91,
                risk_band: 'CRITICAL',
                remaining_hours: 1.5,
                is_overdue: false,
                sla_state: 'APPROACHING',
                due_at: '2026-12-30T08:00:00Z',
                drivers: ['High arterial traffic'],
                recommended_action: 'Escalate to PWD Executive Engineer',
                model_version: 'v1',
                escalation_triggered: true,
              },
              status_history: [],
              notifications: [],
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify([
            {
              event_id: 'aud-adm-1',
              entity_type: 'staff_account',
              entity_id: 'st-1',
              action: 'STAFF_ACCOUNT_PROVISIONED',
              actor_type: 'SUPERVISOR',
              actor_id: 'collector_nanded',
              reasoning_summary: 'Provisioned officer_kinwat_01 for D001',
              timestamp: '2026-12-29T09:00:00Z',
              result: 'ALLOWED',
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    // 1. District Overview + organized sidebar links
    const overview = renderAt('/admin/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Nanded District Command Centre/i })).toBeInTheDocument();
    });
    expect(screen.getAllByRole('link', { name: /All Grievances/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /Department Management/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /Officer \/ Staff Management/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /Assignment Oversight/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /SLA Monitoring/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /Reports/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /User Management/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Department Performance Matrix/i)).toBeInTheDocument();
    expect(screen.getByText('STAFF_ACCOUNT_PROVISIONED')).toBeInTheDocument();
    overview.unmount();

    // 2. All Grievances view
    const grievancesView = renderAt('/admin/dashboard?view=grievances');
    await waitFor(() => {
      expect(screen.getByText(/District-Wide Grievance Register/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Citizen (Nanded)')).toBeInTheDocument();
    grievancesView.unmount();

    // 3. Assignment Oversight view (PATCH /assign)
    const assignView = renderAt('/admin/dashboard?view=assign');
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /District Grievance Assignment & Reassignment Oversight/i })
      ).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/Assigned Officer \/ Supervisor ID/i), {
      target: { value: 'officer_kinwat_01' },
    });
    fireEvent.change(screen.getByLabelText(/Administrative Assignment Reason/i), {
      target: { value: 'Collector balancing arterial corridor backlog' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review & Confirm Assignment/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^confirm$/i }));
    await waitFor(() => {
      expect(apiCalls.some((c) => c.method === 'PATCH' && c.url.endsWith('/assign'))).toBe(true);
    });
    assignView.unmount();

    // 4. Escalations & SLA Command Centre (Acknowledge + Manual Sweep)
    const slaView = renderAt('/admin/escalations');
    await waitFor(() => {
      expect(screen.getByText(/Department-Level SLA Standing/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Acknowledge Alert/i }));
    await waitFor(() => {
      expect(apiCalls.some((c) => c.method === 'POST' && c.url.includes('/acknowledge'))).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: /Run SLA Sweep/i }));
    await waitFor(() => {
      expect(apiCalls.some((c) => c.method === 'POST' && c.url.endsWith('/sweep'))).toBe(true);
    });
    slaView.unmount();

    // 5. Analytics & Reports (Explainable AI + CSV export controls)
    const reportsView = renderAt('/admin/analytics?view=reports');
    await waitFor(() => {
      expect(
        screen.getByText(/District AI Intelligence & Explainable SLA Predictions/i)
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/High arterial traffic corridor/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export Grievances CSV/i })).toBeInTheDocument();
    reportsView.unmount();

    // 6. User Management view (Citizen Account Verification)
    const usersView = renderAt('/admin/staff?view=users');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Verify Citizen Account by ID/i })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/Citizen Account ID/i), {
      target: { value: 'cit-acc-9' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verify Citizen Account/i }));
    await waitFor(() => {
      expect(
        apiCalls.some((c) => c.method === 'POST' && c.url.includes('/api/auth/citizens/cit-acc-9/verify'))
      ).toBe(true);
    });
    usersView.unmount();
  });

  it('renders redesigned Human Reviewer Portal with Overview, Queue, Workspace hydration, rationale validation, decision recording, and History/Audit', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_HUMAN_REVIEWER', 'jwt-reviewer');
    window.sessionStorage.setItem(
      'mastermind_role_meta_HUMAN_REVIEWER',
      JSON.stringify({
        role: 'HUMAN_REVIEWER',
        staff_tier: 'HUMAN_REVIEWER',
        actorId: 'reviewer_nanded_01',
        departmentId: null,
      })
    );
    const apiCalls: Array<{ url: string; method: string; body?: string }> = [];
    let currentDecision: 'PENDING' | 'APPROVED' = 'PENDING';

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      apiCalls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', auth_mode: 'production' }), { status: 200 });
      }
      if (url.endsWith('/api/reviews')) {
        return new Response(
          JSON.stringify([
            {
              review_id: 'rev-101',
              grievance_id: 'grv-hr-1',
              public_reference: 'GRV-2026-HR01',
              reason_codes: ['SENSITIVE_CATEGORY', 'LOW_CONFIDENCE'],
              sensitive: true,
              identity_hiding: true,
              auto_close_blocked: true,
              masked_complainant_label: 'Identity Masked (Policy Protected)',
              decision: currentDecision,
              reviewer_id: currentDecision === 'APPROVED' ? 'reviewer_nanded_01' : null,
              reason: currentDecision === 'APPROVED' ? 'Verified hospital irregularity report' : null,
              reviewed_at: currentDecision === 'APPROVED' ? '2026-12-29T18:30:00Z' : null,
              created_at: '2026-12-29T08:00:00Z',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/reviews/rev-101/decision') && method === 'POST') {
        currentDecision = 'APPROVED';
        return new Response(
          JSON.stringify({
            review_id: 'rev-101',
            grievance_id: 'grv-hr-1',
            public_reference: 'GRV-2026-HR01',
            reason_codes: ['SENSITIVE_CATEGORY', 'LOW_CONFIDENCE'],
            sensitive: true,
            identity_hiding: true,
            auto_close_blocked: true,
            masked_complainant_label: 'Identity Masked (Policy Protected)',
            decision: 'APPROVED',
            reviewer_id: 'reviewer_nanded_01',
            reason: 'Verified hospital irregularity report',
            reviewed_at: '2026-12-29T18:30:00Z',
            created_at: '2026-12-29T08:00:00Z',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/grievances/GRV-2026-HR01')) {
        return new Response(
          JSON.stringify({
            grievance_id: 'grv-hr-1',
            public_reference: 'GRV-2026-HR01',
            language: 'en',
            original_text: 'Protected whistleblowing allegation regarding medicine stock at Civil Hospital.',
            normalised_text: 'Protected whistleblowing allegation regarding medicine stock at Civil Hospital.',
            category_id: 'C007',
            category_label: 'Public Health & Hospital',
            department_id: 'D005',
            department_name: 'Health Department',
            assignee_id: 'officer_health_01',
            broad_location_taluka: 'Nanded',
            broad_location_locality: 'Wazirabad',
            urgency: 'high',
            status: 'HUMAN_REVIEW',
            confidence: 0.62,
            sensitive: true,
            identity_hiding: true,
            policy_decision: 'HUMAN_REVIEW',
            policy_reason_codes: ['SENSITIVE_CATEGORY', 'LOW_CONFIDENCE'],
            auto_close_blocked: true,
            precedents: [
              {
                historical_case_id: 'HIST-77',
                similarity_score: 0.88,
                matched_excerpt: 'Hospital pharmacy stock audit',
                resolution_summary: 'Verified batch register and escalated to District Surgeon.',
                outcome_status: 'RESOLVED',
                advisory_only: true,
              },
            ],
            duplicate_candidates: [],
            sla_prediction: {
              predicted_risk: 0.78,
              risk_band: 'HIGH',
              remaining_hours: 12,
              due_at: '2026-12-30T10:00:00Z',
              drivers: ['Low confidence + high priority'],
              recommended_action: 'Require human oversight before department handling',
              model_version: 'v1',
              escalation_triggered: false,
            },
            audit_events: [
              {
                event_id: 'aud-hr-case-1',
                actor_type: 'AI_SYSTEM',
                actor_id: 'workflow',
                action: 'HUMAN_REVIEW_TRIGGERED',
                entity_type: 'grievance',
                entity_id: 'grv-hr-1',
                reasoning_summary: 'Routed to mandatory human oversight due to sensitive category.',
                timestamp: '2026-12-29T08:05:00Z',
                result: 'SUCCESS',
              },
            ],
            status_history: [],
            notifications: [],
            created_at: '2026-12-29T08:00:00Z',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/grievances')) {
        return new Response(
          JSON.stringify([
            {
              grievance_id: 'grv-hr-1',
              public_reference: 'GRV-2026-HR01',
              original_text: 'Protected whistleblowing allegation regarding medicine stock at Civil Hospital.',
              category_label: 'Public Health & Hospital',
              department_id: 'D005',
              department_name: 'Health Department',
              assignee_id: 'officer_health_01',
              broad_location_taluka: 'Nanded',
              broad_location_locality: 'Wazirabad',
              urgency: 'high',
              status: 'HUMAN_REVIEW',
              confidence: 0.62,
              sensitive: true,
              identity_hiding: true,
              policy_decision: 'HUMAN_REVIEW',
              policy_reason_codes: ['SENSITIVE_CATEGORY', 'LOW_CONFIDENCE'],
              auto_close_blocked: true,
              created_at: '2026-12-29T08:00:00Z',
              sla_prediction: {
                predicted_risk: 0.78,
                risk_band: 'HIGH',
                remaining_hours: 12,
                due_at: '2026-12-30T10:00:00Z',
              },
              status_history: [],
              notifications: [],
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify([
            {
              event_id: 'aud-rev-log-1',
              actor_type: 'HUMAN_REVIEWER',
              actor_id: 'reviewer_nanded_01',
              action: 'HUMAN_REVIEW_APPROVED',
              entity_type: 'human_review',
              entity_id: 'rev-101',
              input_ref: 'GRV-2026-HR01',
              reasoning_summary: 'Verified hospital irregularity report',
              timestamp: '2026-12-29T18:30:00Z',
              result: 'SUCCESS',
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    // 1. Overview, sidebar & workspace hydration
    const queueView = renderAt('/human-review/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Human-in-the-Loop Governance Queue/i })).toBeInTheDocument();
    });
    expect(screen.getAllByRole('link', { name: /Pending Decisions/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /Review History & Audit/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('GRV-2026-HR01')).toBeInTheDocument();
    expect(screen.getByText('AI Auto-Close Hard-Blocked')).toBeInTheDocument();

    // Open Review Workspace -> hydrates precedents & audit
    fireEvent.click(screen.getAllByRole('button', { name: /Open Review Workspace/i })[0]);
    await waitFor(() => {
      expect(screen.getByText(/Verified batch register and escalated to District Surgeon/i)).toBeInTheDocument();
    });

    // Rationale validation rejects empty notes before modal
    fireEvent.click(screen.getByRole('button', { name: /Approve Routing & Proceed/i }));
    expect(screen.getByText(/Please enter a review rationale/i)).toBeInTheDocument();

    // Valid rationale opens ConfirmationModal and submits POST /api/reviews/{id}/decision
    fireEvent.change(screen.getByPlaceholderText(/Document your reasoning for the audit trail/i), {
      target: { value: 'Verified hospital irregularity report' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Approve Routing & Proceed/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^confirm$/i }));
    await waitFor(() => {
      expect(apiCalls.some((c) => c.method === 'POST' && c.url.endsWith('/api/reviews/rev-101/decision'))).toBe(true);
    });
    queueView.unmount();

    // 2. Review History & Audit view
    const historyView = renderAt('/human-review/dashboard?view=history');
    await waitFor(() => {
      expect(screen.getByText(/Completed Human Review Decisions & Audit Trail/i)).toBeInTheDocument();
    });
    expect(screen.getByText('HUMAN_REVIEW_APPROVED')).toBeInTheDocument();
    historyView.unmount();

    // 3. Sensitive & Protected Cases Register
    const sensitiveView = renderAt('/human-review/sensitive-cases');
    await waitFor(() => {
      expect(screen.getByText(/Protected Register Total/i)).toBeInTheDocument();
    });
    expect(screen.getByText('GRV-2026-HR01')).toBeInTheDocument();
    sensitiveView.unmount();
  });
});
