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

describe('Five Portal Identity Login Redirection & Department RBAC Guards', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('blocks department-scoped SUPERVISOR from /admin and /human-review while allowing District Admin', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/health/ready')) {
        return new Response(
          JSON.stringify({
            status: 'ready',
            auth_mode: 'production',
            timestamp: '2026-12-28T00:45:00Z',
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
      if (url.includes('/api/dashboard/sla-risk')) {
        return new Response(
          JSON.stringify({ workloads: [], escalations: [], incidents: [] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    // Department-scoped supervisor (D002) attempting /admin/dashboard sees 403 Unauthorized
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-dept-sup');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'water_sup_01', departmentId: 'D002' })
    );

    const adminAttempt = renderAt('/admin/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Department Operations Console/i })).toBeInTheDocument();
    });
    adminAttempt.unmount();

    const hrAttempt = renderAt('/human-review/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Department Operations Console/i })).toBeInTheDocument();
    });
    hrAttempt.unmount();

    // Department-scoped supervisor CAN access /department/dashboard
    const deptAttempt = renderAt('/department/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Department Operations Console/i })).toBeInTheDocument();
    });
    deptAttempt.unmount();

    // District Admin (SUPERVISOR with departmentId: null) CAN access /admin/dashboard
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'collector_nanded', departmentId: null })
    );
    const collectorAttempt = renderAt('/admin/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Nanded District Command Centre/i })).toBeInTheDocument();
    });
    collectorAttempt.unmount();
  });

  it('redirects a department-scoped SUPERVISOR away from /admin/dashboard even if DISTRICT_ADMIN was selected in dropdown', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/health/ready')) {
        return new Response(
          JSON.stringify({
            status: 'ready',
            auth_mode: 'production',
            timestamp: '2026-12-28T00:45:00Z',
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
              department_name: 'Water Supply',
              service_scope: 'Water supply',
              jurisdiction_type: 'District-wide',
              jurisdiction_mapping: 'All',
              contact_email_demo: 'demo@example.invalid',
              contact_channel: 'Mock',
              mock_webhook_id: 'MOCK-2',
              is_real_contact: false,
              notes: 'Demo',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/auth/login')) {
        return new Response(
          JSON.stringify({
            access_token: 'jwt-dept-sup-2',
            actor_type: 'SUPERVISOR',
            actor_id: 'water_sup_01',
            department_id: 'D002',
            session_id: 'staff-dsup-99',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            actor_type: 'SUPERVISOR',
            actor_id: 'water_sup_01',
            department_id: 'D002',
            session_id: 'staff-dsup-99',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dashboard/sla-risk')) {
        return new Response(
          JSON.stringify({ workloads: [], escalations: [], incidents: [] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    renderAt('/');
    fireEvent.change(screen.getByLabelText(/select portal role/i), {
      target: { value: 'DISTRICT_ADMIN' },
    });
    fireEvent.change(screen.getByLabelText(/email address \/ staff actor id/i), {
      target: { value: 'water_sup_01' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'SupWater#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /sign in to portal/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Department Operations Console/i })).toBeInTheDocument();
    });
  });
});
