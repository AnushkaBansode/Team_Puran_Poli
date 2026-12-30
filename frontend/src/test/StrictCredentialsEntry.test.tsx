import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';

const originalFetch = globalThis.fetch;

function renderAt(initialRoute = '/') {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <AppRoutes />
    </MemoryRouter>
  );
}

function buildAuthMockFetch(loginCalls: Array<Record<string, unknown>>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const hdrs = new Headers(init?.headers);

    if (url.endsWith('/api/health')) {
      return new Response(
        JSON.stringify({ status: 'ok', auth_mode: 'production', database_dialect: 'postgresql' }),
        { status: 200 }
      );
    }
    if (url.includes('/api/health/ready')) {
      return new Response(
        JSON.stringify({
          status: 'ready',
          health_state: 'operational',
          auth_mode: 'production',
          timestamp: '2026-12-28T03:10:00Z',
          checks: {
            database: { status: 'ready', dialect: 'postgresql', postgres_configured: true },
            master_data: { status: 'ready', categories_count: 30, departments_count: 20 },
            checkpointer: { status: 'ready', persistent_postgres: true },
            sla_model: { status: 'ready', model_version: 'v1' },
            rag_vector_store: { status: 'ready', indexed_vectors: 800 },
            sla_scheduler: { enabled: false, runs: 0, errors: 0 },
          },
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/api/departments')) {
      return new Response(
        JSON.stringify([
          {
            department_id: 'D002',
            department_name: 'Water Supply & Sanitation',
            service_scope: 'Water',
            jurisdiction_type: 'Municipal',
            jurisdiction_mapping: 'Nanded',
            contact_channel: 'SIMULATED_PORTAL_SINK',
            mock_webhook_id: 'wh-d002',
          },
        ]),
        { status: 200 }
      );
    }
    if (url.endsWith('/api/auth/citizen-login')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      loginCalls.push({ endpoint: 'citizen-login', ...body });
      return new Response(
        JSON.stringify({
          access_token: 'jwt-citizen-strict',
          actor_type: 'CITIZEN',
          actor_id: 'cit-reg-1',
          session_id: 'sess-cit-reg-1',
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/api/auth/login')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      loginCalls.push({ endpoint: 'staff-login', ...body });
      const role = String(body.role);
      const username = String(body.username);
      const isDeptSup = role === 'SUPERVISOR' && username.includes('dept');
      const dept =
        role === 'OFFICER' || isDeptSup ? 'D002' : null;
      const tokenMap: Record<string, string> = {
        OFFICER: 'jwt-officer-strict',
        HUMAN_REVIEWER: 'jwt-reviewer-strict',
        SUPERVISOR: isDeptSup ? 'jwt-deptsup-strict' : 'jwt-collector-strict',
      };
      return new Response(
        JSON.stringify({
          access_token: tokenMap[role],
          actor_type: role,
          actor_id: username,
          department_id: dept,
          session_id: `sess-${username}`,
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/api/auth/me')) {
      const auth = hdrs.get('Authorization') ?? '';
      if (auth.includes('jwt-collector-strict')) {
        return new Response(
          JSON.stringify({
            actor_type: 'SUPERVISOR',
            actor_id: 'collector_nanded',
            department_id: null,
          }),
          { status: 200 }
        );
      }
      if (auth.includes('jwt-deptsup-strict')) {
        return new Response(
          JSON.stringify({
            actor_type: 'SUPERVISOR',
            actor_id: 'dept_sup_d002',
            department_id: 'D002',
          }),
          { status: 200 }
        );
      }
      if (auth.includes('jwt-officer-strict')) {
        return new Response(
          JSON.stringify({
            actor_type: 'OFFICER',
            actor_id: 'officer_water',
            department_id: 'D002',
          }),
          { status: 200 }
        );
      }
      if (auth.includes('jwt-reviewer-strict')) {
        return new Response(
          JSON.stringify({
            actor_type: 'HUMAN_REVIEWER',
            actor_id: 'reviewer_01',
            department_id: null,
          }),
          { status: 200 }
        );
      }
    }
    if (url.includes('/api/dashboard/sla-risk')) {
      return new Response(
        JSON.stringify({ workloads: [], escalations: [], incidents: [] }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify([]), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('Strict Credentials-Only Portal Entry', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('shows no active-session banner or Enter Portal button when Collector or Citizen returns to landing page', async () => {
    const loginCalls: Array<Record<string, unknown>> = [];
    globalThis.fetch = buildAuthMockFetch(loginCalls);

    // 1. District Collector logs in via credentials
    const collectorView = renderAt('/');
    fireEvent.change(screen.getByLabelText(/select portal role/i), {
      target: { value: 'DISTRICT_ADMIN' },
    });
    fireEvent.change(screen.getByLabelText(/email address \/ staff actor id/i), {
      target: { value: 'collector_nanded' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'CollectorPass#1' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /sign in to portal/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Nanded District Command Centre/i })).toBeInTheDocument();
    });
    collectorView.unmount();

    // 2. Return to '/' (simulating browser back / refresh / revisit): no banner, no Enter Portal, clean empty inputs
    const backView = renderAt('/');
    expect(screen.queryByRole('button', { name: /enter portal/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Active Verified Citizen Session/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/SUPERVISOR \(collector_nanded\)/i)).not.toBeInTheDocument();
    expect((screen.getByLabelText(/select portal role/i) as HTMLSelectElement).value).toBe('CITIZEN');
    expect((screen.getByLabelText(/email address \/ staff actor id/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^password$/i) as HTMLInputElement).value).toBe('');

    // Trying to submit without re-selecting role & re-entering credentials fails validation cleanly
    fireEvent.click(screen.getByRole('button', { name: /sign in to portal/i }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // Collector must re-select role & re-enter credentials to enter portal again
    fireEvent.change(screen.getByLabelText(/select portal role/i), {
      target: { value: 'DISTRICT_ADMIN' },
    });
    fireEvent.change(screen.getByLabelText(/email address \/ staff actor id/i), {
      target: { value: 'collector_nanded' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'CollectorPass#1' },
    });
    fireEvent.click(screen.getByRole('button', { name: /sign in to portal/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Nanded District Command Centre/i })).toBeInTheDocument();
    });
    backView.unmount();

    // 3. Registered Citizen logs in and returns to '/' -> no Enter Portal or Active Verified Citizen Session banner
    window.localStorage.clear();
    window.sessionStorage.clear();
    const citizenView = renderAt('/');
    fireEvent.change(screen.getByLabelText(/email address \/ staff actor id/i), {
      target: { value: 'citizen@nanded.example.in' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'CitizenPass#1' },
    });
    fireEvent.click(screen.getByRole('button', { name: /sign in to portal/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Your Voice\. Your Nanded\. Your Right to Be Heard\./i })).toBeInTheDocument();
    });
    citizenView.unmount();

    const citizenBackView = renderAt('/');
    expect(screen.queryByRole('button', { name: /enter portal/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Active Verified Citizen Session/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Signed in as Registered Citizen/i)).not.toBeInTheDocument();
    expect((screen.getByLabelText(/email address \/ staff actor id/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^password$/i) as HTMLInputElement).value).toBe('');
    citizenBackView.unmount();
  });

  it('blocks direct unauthenticated navigation to all protected dashboards and routes all five roles properly on login', async () => {
    const loginCalls: Array<Record<string, unknown>> = [];
    globalThis.fetch = buildAuthMockFetch(loginCalls);

    // Unauthenticated users cannot enter protected routes directly
    for (const protectedRoute of [
      '/citizen/dashboard',
      '/officer/dashboard',
      '/department/dashboard',
      '/human-review/dashboard',
      '/admin/dashboard',
      '/admin/staff',
    ]) {
      const view = renderAt(protectedRoute);
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /portal sign-in/i })).toBeInTheDocument();
      });
      view.unmount();
    }

    // Verify all 5 roles authenticate explicitly and route to their matching dashboards
    const flows: Array<{
      uiRole: string;
      username: string;
      password: string;
      expectedHeading: RegExp;
    }> = [
      {
        uiRole: 'CITIZEN',
        username: 'citizen@nanded.example.in',
        password: 'CitizenPass#1',
        expectedHeading: /Your Voice\. Your Nanded\. Your Right to Be Heard\./i,
      },
      {
        uiRole: 'DEPARTMENT_OFFICER',
        username: 'officer_water',
        password: 'OfficerPass#1',
        expectedHeading: /Officer Workbench/i,
      },
      {
        uiRole: 'DEPARTMENT_SUPERVISOR',
        username: 'dept_sup_d002',
        password: 'DeptSupPass#1',
        expectedHeading: /Department Operations Console/i,
      },
      {
        uiRole: 'HUMAN_REVIEWER',
        username: 'reviewer_01',
        password: 'ReviewerPass#1',
        expectedHeading: /Human-in-the-Loop Governance Queue/i,
      },
      {
        uiRole: 'DISTRICT_ADMIN',
        username: 'collector_nanded',
        password: 'CollectorPass#1',
        expectedHeading: /Nanded District Command Centre/i,
      },
    ];

    for (const flow of flows) {
      window.localStorage.clear();
      window.sessionStorage.clear();
      const view = renderAt('/');
      fireEvent.change(screen.getByLabelText(/select portal role/i), {
        target: { value: flow.uiRole },
      });
      fireEvent.change(screen.getByLabelText(/email address \/ staff actor id/i), {
        target: { value: flow.username },
      });
      fireEvent.change(screen.getByLabelText(/^password$/i), {
        target: { value: flow.password },
      });
      fireEvent.click(screen.getByRole('button', { name: /sign in to portal/i }));
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: flow.expectedHeading })).toBeInTheDocument();
      });
      view.unmount();
    }
  });
});
