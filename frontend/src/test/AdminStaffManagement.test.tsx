import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { LanguageProvider } from '../context/LanguageContext';
import { AdminStaffPage } from '../pages/admin/AdminStaffPage';

const originalFetch = globalThis.fetch;

const DEPARTMENTS_FIXTURE = [
  {
    department_id: 'D001',
    department_name: 'Public Works & Roads',
    service_scope: 'Roads and bridges',
    jurisdiction_type: 'District',
    jurisdiction_mapping: 'All talukas',
    contact_channel: 'SIMULATED_PORTAL_SINK',
    mock_webhook_id: 'wh-d001',
  },
  {
    department_id: 'D002',
    department_name: 'Water Supply & Sanitation',
    service_scope: 'Piped water & sanitation',
    jurisdiction_type: 'Municipal',
    jurisdiction_mapping: 'Nanded City',
    contact_channel: 'SIMULATED_PORTAL_SINK',
    mock_webhook_id: 'wh-d002',
  },
];

const INITIAL_STAFF_FIXTURE = [
  {
    staff_id: 'staff-adm-1',
    username: 'collector_nanded',
    full_name: 'District Collector Nanded',
    role: 'SUPERVISOR',
    staff_tier: 'DISTRICT_ADMIN',
    department_id: null,
    is_active: true,
    provisioned_by: 'cli_operator',
    created_at: '2026-12-28T00:10:00Z',
  },
  {
    staff_id: 'staff-off-old',
    username: 'roads_inactive_01',
    full_name: 'Former Roads Officer',
    role: 'OFFICER',
    staff_tier: 'DEPARTMENT_OFFICER',
    department_id: 'D001',
    is_active: false,
    provisioned_by: 'collector_nanded',
    created_at: '2026-12-28T00:15:00Z',
  },
];

function setDistrictAdminSession() {
  window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-district-admin');
  window.sessionStorage.setItem(
    'mastermind_role_meta_SUPERVISOR',
    JSON.stringify({ role: 'SUPERVISOR', actorId: 'collector_nanded', departmentId: null })
  );
}

function renderAt(initialRoute: string) {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <AppRoutes />
    </MemoryRouter>
  );
}

describe('Administrator Staff Management Module', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('loads staff directory & departments via APIs, supports search/filtering, and adds sidebar link', async () => {
    setDistrictAdminSession();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/health')) {
        return new Response(
          JSON.stringify({ status: 'ok', auth_mode: 'production', database_dialect: 'postgresql' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/departments')) {
        return new Response(JSON.stringify(DEPARTMENTS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/auth/staff')) {
        return new Response(JSON.stringify(INITIAL_STAFF_FIXTURE), { status: 200 });
      }
      if (url.includes('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            actor_type: 'SUPERVISOR',
            actor_id: 'collector_nanded',
            department_id: null,
            auth_mode: 'production',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderAt('/admin/staff');

    await waitFor(() => {
      expect(screen.getByText('collector_nanded')).toBeInTheDocument();
      expect(screen.getByText('roads_inactive_01')).toBeInTheDocument();
    });

    // Sidebar link exists
    const staffNavLink = screen.getByRole('link', { name: /Staff Management/i });
    expect(staffNavLink).toHaveAttribute('href', '/admin/staff');

    // Departments resolved dynamically in directory and dropdown
    expect(screen.getAllByText(/Public Works & Roads/i).length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('option', { name: 'D002 — Water Supply & Sanitation' }).length
    ).toBeGreaterThanOrEqual(2);

    // Active / Inactive badges rendered
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Inactive').length).toBeGreaterThan(0);

    // Search filters cleanly
    const searchInput = screen.getByPlaceholderText(/Search name, username, department/i);
    fireEvent.change(searchInput, { target: { value: 'District Collector Nanded' } });
    expect(screen.getByText('collector_nanded')).toBeInTheDocument();
    expect(screen.queryByText('roads_inactive_01')).not.toBeInTheDocument();

    // Clear search and test status filter
    fireEvent.change(searchInput, { target: { value: '' } });
    const statusFilter = screen.getByLabelText('Filter by Status');
    fireEvent.change(statusFilter, { target: { value: 'inactive' } });
    expect(screen.getByText('roads_inactive_01')).toBeInTheDocument();
    expect(screen.queryByText('collector_nanded')).not.toBeInTheDocument();
  });

  it('enforces department selection rules and provisions all four staff tiers cleanly without storing passwords', async () => {
    setDistrictAdminSession();
    const staffStore = [...INITIAL_STAFF_FIXTURE];
    const postedBodies: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.endsWith('/api/health')) {
        return new Response(
          JSON.stringify({ status: 'ok', auth_mode: 'production', database_dialect: 'postgresql' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/departments')) {
        return new Response(JSON.stringify(DEPARTMENTS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/auth/staff') && method === 'GET') {
        return new Response(JSON.stringify(staffStore), { status: 200 });
      }
      if (url.endsWith('/api/auth/staff/provision') && method === 'POST') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        postedBodies.push(parsed);
        const tier = String(parsed.staff_tier);
        const role =
          tier === 'DEPARTMENT_OFFICER'
            ? 'OFFICER'
            : tier === 'HUMAN_REVIEWER'
              ? 'HUMAN_REVIEWER'
              : 'SUPERVISOR';
        const created = {
          staff_id: `staff-new-${staffStore.length + 1}`,
          username: String(parsed.username),
          full_name: String(parsed.full_name),
          role,
          staff_tier: tier,
          department_id: parsed.department_id ?? null,
          is_active: true,
          provisioned_by: 'collector_nanded',
          created_at: '2026-12-28T03:00:00Z',
        };
        staffStore.push(created as (typeof staffStore)[number]);
        return new Response(JSON.stringify(created), { status: 201 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    renderAt('/admin/staff');
    await waitFor(() => {
      expect(
        screen.getAllByRole('option', { name: 'D002 — Water Supply & Sanitation' }).length
      ).toBeGreaterThanOrEqual(2);
    });

    const fullNameInput = screen.getByLabelText(/Full Name/i) as HTMLInputElement;
    const usernameInput = screen.getByLabelText(/^Username/i) as HTMLInputElement;
    const tierSelect = screen.getByLabelText(/^Staff Tier/i) as HTMLSelectElement;
    const deptSelect = screen.getByLabelText(/Assigned Department/i) as HTMLSelectElement;
    const passwordInput = screen.getByLabelText(/Initial Password/i, {
      selector: 'input',
    }) as HTMLInputElement;
    const submitBtn = screen.getByRole('button', { name: /Create Staff Account/i });

    // 1. DEPARTMENT_OFFICER requires a department before POSTing
    expect(deptSelect.disabled).toBe(false);
    fireEvent.change(fullNameInput, { target: { value: 'Rajesh Deshmukh' } });
    fireEvent.change(usernameInput, { target: { value: 'water_officer_01' } });
    fireEvent.change(passwordInput, { target: { value: 'WaterPass#2026' } });
    fireEvent.click(submitBtn);
    expect(
      await screen.findByText(/Please select a department for Department Officer and Department Supervisor/i)
    ).toBeInTheDocument();
    expect(postedBodies).toHaveLength(0);

    // Select D002 and submit DEPARTMENT_OFFICER
    fireEvent.change(deptSelect, { target: { value: 'D002' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/water_officer_01/i);
      expect(screen.getAllByText('water_officer_01').length).toBeGreaterThanOrEqual(2);
    });

    expect(postedBodies[0]).toEqual({
      username: 'water_officer_01',
      full_name: 'Rajesh Deshmukh',
      staff_tier: 'DEPARTMENT_OFFICER',
      department_id: 'D002',
      password: 'WaterPass#2026',
    });
    expect(postedBodies[0]).not.toHaveProperty('role');
    expect(passwordInput.value).toBe('');

    // Verify password is never stored in web storage
    const allStorage = JSON.stringify({ ...window.localStorage, ...window.sessionStorage });
    expect(allStorage).not.toContain('WaterPass#2026');

    // 2. DEPARTMENT_SUPERVISOR keeps department enabled and provisions with D001
    fireEvent.change(tierSelect, { target: { value: 'DEPARTMENT_SUPERVISOR' } });
    expect(deptSelect.disabled).toBe(false);
    fireEvent.change(fullNameInput, { target: { value: 'Sneha Kulkarni' } });
    fireEvent.change(usernameInput, { target: { value: 'roads_sup_01' } });
    fireEvent.change(deptSelect, { target: { value: 'D001' } });
    fireEvent.change(passwordInput, { target: { value: 'SupRoads#2026' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/roads_sup_01/i);
      expect(screen.getAllByText('roads_sup_01').length).toBeGreaterThanOrEqual(2);
    });
    expect(postedBodies[1].department_id).toBe('D001');
    expect(postedBodies[1].staff_tier).toBe('DEPARTMENT_SUPERVISOR');

    // 3. HUMAN_REVIEWER disables and clears department_id
    fireEvent.change(tierSelect, { target: { value: 'DEPARTMENT_OFFICER' } });
    fireEvent.change(deptSelect, { target: { value: 'D002' } });
    fireEvent.change(tierSelect, { target: { value: 'HUMAN_REVIEWER' } });
    expect(deptSelect.disabled).toBe(true);
    expect(deptSelect.value).toBe('');
    expect(screen.getByText(/Department assignment is disabled and omitted/i)).toBeInTheDocument();

    fireEvent.change(fullNameInput, { target: { value: 'Meera Joshi' } });
    fireEvent.change(usernameInput, { target: { value: 'reviewer_01' } });
    fireEvent.change(passwordInput, { target: { value: 'ReviewPass#2026' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/reviewer_01/i);
      expect(screen.getAllByText('reviewer_01').length).toBeGreaterThanOrEqual(2);
    });
    expect(postedBodies[2]).toMatchObject({
      username: 'reviewer_01',
      staff_tier: 'HUMAN_REVIEWER',
      department_id: null,
    });

    // 4. DISTRICT_ADMIN also disables department_id and sends null
    fireEvent.change(tierSelect, { target: { value: 'DISTRICT_ADMIN' } });
    expect(deptSelect.disabled).toBe(true);
    expect(deptSelect.value).toBe('');

    fireEvent.change(fullNameInput, { target: { value: 'Additional Collector' } });
    fireEvent.change(usernameInput, { target: { value: 'collector_02' } });
    fireEvent.change(passwordInput, { target: { value: 'Collector#2026' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/collector_02/i);
      expect(screen.getAllByText('collector_02').length).toBeGreaterThanOrEqual(2);
    });
    expect(postedBodies[3]).toMatchObject({
      username: 'collector_02',
      staff_tier: 'DISTRICT_ADMIN',
      department_id: null,
    });
  });

  it('handles API 409/422 provisioning errors and directory fetch errors without fake accounts', async () => {
    setDistrictAdminSession();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', auth_mode: 'production' }), { status: 200 });
      }
      if (url.endsWith('/api/departments')) {
        return new Response(JSON.stringify(DEPARTMENTS_FIXTURE), { status: 200 });
      }
      if (url.endsWith('/api/auth/staff') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/auth/staff/provision') && method === 'POST') {
        return new Response(
          JSON.stringify({ detail: "Staff username 'collector_nanded' is already provisioned." }),
          { status: 409 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const view = renderAt('/admin/staff');

    await waitFor(() => {
      expect(screen.getByText(/No Provisioned Staff Accounts Found/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Collector Dup' } });
    fireEvent.change(screen.getByLabelText(/^Username/i), { target: { value: 'collector_nanded' } });
    fireEvent.change(screen.getByLabelText(/Assigned Department/i), { target: { value: 'D002' } });
    fireEvent.change(screen.getByLabelText(/Initial Password/i, { selector: 'input' }), {
      target: { value: 'ValidPass#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create Staff Account/i }));

    expect(
      await screen.findByText(/Staff username 'collector_nanded' is already provisioned/i)
    ).toBeInTheDocument();

    // 422 Pydantic validation array parses into readable message cleanly
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/auth/staff/provision') && method === 'POST') {
        return new Response(
          JSON.stringify({
            detail: [{ msg: 'Value error, department_id is required when provisioning DEPARTMENT_OFFICER.' }],
          }),
          { status: 422 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    fireEvent.click(screen.getByRole('button', { name: /Create Staff Account/i }));
    expect(
      await screen.findByText(/department_id is required when provisioning DEPARTMENT_OFFICER/i)
    ).toBeInTheDocument();

    view.unmount();

    // Directory API 500 surfaces ErrorState cleanly
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/staff')) {
        return new Response(JSON.stringify({ detail: 'Database error loading staff' }), { status: 500 });
      }
      if (url.endsWith('/api/departments')) {
        return new Response(JSON.stringify(DEPARTMENTS_FIXTURE), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok', auth_mode: 'production' }), { status: 200 });
    }) as unknown as typeof fetch;

    renderAt('/admin/staff');
    expect(await screen.findByText(/Database error loading staff/i)).toBeInTheDocument();
  });

  it('enforces District Admin route & component protection against non-admin roles', async () => {
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL) => new Response(JSON.stringify([]), { status: 200 })
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    // 1. Unauthenticated visitor redirects away from /admin/staff
    const unauthView = renderAt('/admin/staff');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign In to Portal/i })).toBeInTheDocument();
    });
    expect(screen.queryByText(/Provision New Staff Account/i)).not.toBeInTheDocument();
    unauthView.unmount();

    // 2. Department Supervisor (D002) cannot access /admin/staff
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-dept-sup');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'dept_sup_d002', departmentId: 'D002' })
    );
    const deptSupView = renderAt('/admin/staff');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Department Operations Console/i })).toBeInTheDocument();
    });
    deptSupView.unmount();

    // 3. Direct component render also enforces District Admin scope before calling /api/auth/staff
    const staffFetchCountBeforeDirect = fetchSpy.mock.calls.filter((call) =>
      String(call[0]).includes('/api/auth/staff')
    ).length;

    render(
      <MemoryRouter>
        <LanguageProvider>
          <AdminStaffPage />
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(await screen.findByText(/DISTRICT_ADMIN_REQUIRED/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create Staff Account/i })).not.toBeInTheDocument();

    const staffFetchCountAfterDirect = fetchSpy.mock.calls.filter((call) =>
      String(call[0]).includes('/api/auth/staff')
    ).length;
    expect(staffFetchCountAfterDirect).toBe(staffFetchCountBeforeDirect);
  });
});
