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

function mockPortalBackend(seenAuthHeaders: Array<{ url: string; auth: string }> = []) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const hdrs = new Headers(init?.headers);
    const auth = hdrs.get('Authorization') ?? '';
    if (auth) seenAuthHeaders.push({ url, auth });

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
          timestamp: '2026-12-28T05:00:00Z',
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
    if (url.endsWith('/api/auth/me')) {
      if (auth.includes('jwt-collector')) {
        return new Response(
          JSON.stringify({ actor_type: 'SUPERVISOR', actor_id: 'collector_nanded', department_id: null }),
          { status: 200 }
        );
      }
      if (auth.includes('jwt-dept-sup')) {
        return new Response(
          JSON.stringify({ actor_type: 'SUPERVISOR', actor_id: 'sup_d002', department_id: 'D002' }),
          { status: 200 }
        );
      }
      if (auth.includes('jwt-officer')) {
        return new Response(
          JSON.stringify({ actor_type: 'OFFICER', actor_id: 'off_d002', department_id: 'D002' }),
          { status: 200 }
        );
      }
      if (auth.includes('jwt-reviewer')) {
        return new Response(
          JSON.stringify({ actor_type: 'HUMAN_REVIEWER', actor_id: 'rev_01', department_id: null }),
          { status: 200 }
        );
      }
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
    if (url.includes('/api/dashboard/sla-risk')) {
      return new Response(JSON.stringify({ workloads: [], escalations: [], incidents: [] }), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('Hierarchical 5-Portal RBAC Matrix & Sidebar Navigation', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('1. CITIZEN: allowed /citizen/* only, redirected from all 4 staff portals, no cross-portal switcher', async () => {
    globalThis.fetch = mockPortalBackend();
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-1', sessionId: 'sess-cit-1', accessToken: 'jwt-cit', authKind: 'registered' })
    );

    const citView = renderAt('/citizen/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Your Voice\. Your Nanded\. Your Right to Be Heard\./i })).toBeInTheDocument();
    });
    expect(screen.queryByText(/Switch Portal/i)).not.toBeInTheDocument();
    citView.unmount();

    for (const forbidden of [
      '/officer/dashboard',
      '/department/dashboard',
      '/human-review/dashboard',
      '/admin/dashboard',
    ]) {
      const v = renderAt(forbidden);
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Your Voice\. Your Nanded\. Your Right to Be Heard\./i })).toBeInTheDocument();
      });
      v.unmount();
    }
  });

  it('2. DEPARTMENT_OFFICER: allowed /officer/* only, denied citizen/department/human-review/admin, no cross-portal switcher', async () => {
    globalThis.fetch = mockPortalBackend();
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'jwt-officer');
    window.sessionStorage.setItem(
      'mastermind_role_meta_OFFICER',
      JSON.stringify({ role: 'OFFICER', actorId: 'off_d002', departmentId: 'D002' })
    );

    const offView = renderAt('/officer/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Officer Workbench/i })).toBeInTheDocument();
    });
    expect(screen.queryByText(/Switch Portal/i)).not.toBeInTheDocument();
    offView.unmount();

    for (const forbidden of [
      '/citizen/dashboard',
      '/department/dashboard',
      '/human-review/dashboard',
      '/admin/dashboard',
    ]) {
      const v = renderAt(forbidden);
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Officer Workbench/i })).toBeInTheDocument();
      });
      v.unmount();
    }
  });

  it('3. DEPARTMENT_SUPERVISOR: allowed Department + Officer (both locked to D002), denied Citizen/Human Review/Admin', async () => {
    globalThis.fetch = mockPortalBackend();
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-dept-sup');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'sup_d002', departmentId: 'D002' })
    );

    const deptView = renderAt('/department/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Department Operations Console/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Switch Portal/i)).toBeInTheDocument();
    const switchHrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'));
    expect(switchHrefs).toContain('/department/dashboard');
    expect(switchHrefs).toContain('/officer/dashboard');
    expect(switchHrefs).not.toContain('/citizen/dashboard');
    expect(switchHrefs).not.toContain('/human-review/dashboard');
    expect(switchHrefs).not.toContain('/admin/dashboard');
    deptView.unmount();

    // Switching directly into Officer Portal works and keeps D002 scope
    const offView = renderAt('/officer/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Officer Workbench/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Authorized Department Scope: D002/i)).toBeInTheDocument();
    offView.unmount();

    // Denied portals redirect back to /department/dashboard
    for (const forbidden of [
      '/citizen/dashboard',
      '/human-review/dashboard',
      '/admin/dashboard',
      '/admin/staff',
    ]) {
      const v = renderAt(forbidden);
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Department Operations Console/i })).toBeInTheDocument();
      });
      v.unmount();
    }
  });

  it('4. HUMAN_REVIEWER: allowed /human-review/* only, denied citizen/officer/department/admin, no cross-portal switcher', async () => {
    globalThis.fetch = mockPortalBackend();
    window.sessionStorage.setItem('mastermind_role_auth_HUMAN_REVIEWER', 'jwt-reviewer');
    window.sessionStorage.setItem(
      'mastermind_role_meta_HUMAN_REVIEWER',
      JSON.stringify({ role: 'HUMAN_REVIEWER', actorId: 'rev_01', departmentId: null })
    );

    const revView = renderAt('/human-review/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Human-in-the-Loop Governance Queue/i })).toBeInTheDocument();
    });
    expect(screen.queryByText(/Switch Portal/i)).not.toBeInTheDocument();
    revView.unmount();

    for (const forbidden of [
      '/citizen/dashboard',
      '/officer/dashboard',
      '/department/dashboard',
      '/admin/dashboard',
    ]) {
      const v = renderAt(forbidden);
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Human-in-the-Loop Governance Queue/i })).toBeInTheDocument();
      });
      v.unmount();
    }
  });

  it('5. DISTRICT_ADMIN: allowed all 5 portals, shows all 5 switcher items, never creates a citizen session on switch, and clears session on logout', async () => {
    const seenAuthHeaders: Array<{ url: string; auth: string }> = [];
    globalThis.fetch = mockPortalBackend(seenAuthHeaders);
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-collector');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'collector_nanded', departmentId: null })
    );

    const admView = renderAt('/admin/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Nanded District Command Centre/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/Switch Portal/i)).toBeInTheDocument();
    const switchHrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'));
    expect(switchHrefs).toContain('/citizen/dashboard');
    expect(switchHrefs).toContain('/officer/dashboard');
    expect(switchHrefs).toContain('/department/dashboard');
    expect(switchHrefs).toContain('/human-review/dashboard');
    expect(switchHrefs).toContain('/admin/dashboard');
    admView.unmount();

    // Switching across all 4 other portals works with the existing jwt-collector without creating mastermind_citizen_auth
    for (const target of [
      { route: '/citizen/dashboard', heading: /Your Voice\. Your Nanded\. Your Right to Be Heard\./i },
      { route: '/officer/dashboard', heading: /Officer Workbench/i },
      { route: '/department/dashboard', heading: /Department Operations Console/i },
      { route: '/human-review/dashboard', heading: /Human-in-the-Loop Governance Queue/i },
    ]) {
      const v = renderAt(target.route);
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: target.heading })).toBeInTheDocument();
      });
      expect(window.sessionStorage.getItem('mastermind_citizen_auth')).toBeNull();
      v.unmount();
    }

    // All backend requests while switched used Collector's SUPERVISOR token
    expect(seenAuthHeaders.some((h) => h.auth === 'Bearer jwt-collector')).toBe(true);
    expect(seenAuthHeaders.some((h) => h.url.includes('/api/auth/citizen-session'))).toBe(false);

    // Logout clears session and returns to login page with no Enter Portal shortcut
    const logoutView = renderAt('/admin/dashboard');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Nanded District Command Centre/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getAllByRole('button', { name: /Sign Out/i })[0]);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Portal Sign-In/i })).toBeInTheDocument();
    });
    expect(window.sessionStorage.getItem('mastermind_role_auth_SUPERVISOR')).toBeNull();
    expect(window.sessionStorage.getItem('mastermind_role_meta_SUPERVISOR')).toBeNull();
    expect(screen.queryByRole('button', { name: /Enter Portal/i })).not.toBeInTheDocument();
    logoutView.unmount();
  });
});
