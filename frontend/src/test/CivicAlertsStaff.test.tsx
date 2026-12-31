import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import type {
  CivicAlertStaffOut,
  CivicIncidentEligibilityResult,
} from '../types/civicAlert';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_ELIGIBLE: CivicIncidentEligibilityResult = {
  incident_id: 'inc-staff-1',
  eligible: true,
  reason_code: 'ELIGIBLE_SHARED_CIVIC_INFRASTRUCTURE',
  reason_summary: 'Shared public civic infrastructure outage in Taroda Naka.',
  eligibility_basis: 'SHARED_CIVIC_INFRASTRUCTURE',
  category_id: 'C003',
  category_label: 'Water Supply — Pipeline leakage',
  department_id: 'D002',
  department_name: 'Water Supply Department',
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Taroda Naka',
  normalized_taluka: 'nanded',
  normalized_locality: 'taroda naka',
  linked_grievance_count: 3,
  distinct_citizen_session_count: 2,
  unresolved_grievance_count: 3,
  has_existing_alert: false,
  existing_alert_id: null,
};

const PENDING_ALERT: CivicAlertStaffOut = {
  alert_id: 'ca-staff-001',
  incident_id: 'inc-staff-1',
  category_id: 'C003',
  category_label: 'Water Supply — Pipeline leakage',
  department_id: 'D002',
  department_name: 'Water Supply Department',
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Taroda Naka',
  normalized_taluka: 'nanded',
  normalized_locality: 'taroda naka',
  public_title: 'Water supply disruption — Taroda Naka',
  public_summary: 'Water Supply Department crews are inspecting feeder leakage in Taroda Naka.',
  generation_source: 'DETERMINISTIC',
  lifecycle_status: 'PENDING_APPROVAL',
  public_progress_status: 'INVESTIGATING',
  physical_repair_verified: false,
  proposed_by_actor_id: 'off_d2',
  approved_by_actor_id: null,
  approved_at: null,
  published_at: null,
  resolved_at: null,
  withdrawn_at: null,
  withdrawal_reason: null,
  expires_at: null,
  resolution_public_note: null,
  affected_citizen_count: 11,
  created_at: '2026-12-30T08:00:00Z',
  updated_at: '2026-12-30T08:30:00Z',
  version: 1,
};

const PUBLISHED_ALERT: CivicAlertStaffOut = {
  ...PENDING_ALERT,
  alert_id: 'ca-staff-002',
  lifecycle_status: 'PUBLISHED',
  approved_by_actor_id: 'sup_d2',
  approved_at: '2026-12-30T09:00:00Z',
  published_at: '2026-12-30T09:00:00Z',
  version: 2,
};

describe('Zero-Complaint Civic Alerts Staff Management UI (Officer / Supervisor / Admin)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows Officer to inspect eligible incidents, draft advisories, and update progress without Supervisor publish controls', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'jwt-off');
    window.sessionStorage.setItem(
      'mastermind_role_meta_OFFICER',
      JSON.stringify({ role: 'OFFICER', actorId: 'off_d2', departmentId: 'D002' })
    );

    const calls: Array<{ url: string; method: string; body?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

        if (url.endsWith('/api/health')) {
          return jsonResp({ status: 'ok', auth_mode: 'production' });
        }
        if (url.includes('/api/civic-alerts/staff/alerts') && method === 'GET') {
          return jsonResp({
            items: [PENDING_ALERT, PUBLISHED_ALERT],
            total: 2,
            limit: 50,
            offset: 0,
            has_more: false,
            department_scope: 'D002',
          });
        }
        if (url.includes('/api/civic-alerts/staff/eligible-incidents')) {
          return jsonResp({ items: [SAMPLE_ELIGIBLE], total: 1 });
        }
        if (url.includes('/api/civic-alerts/staff/drafts') && method === 'POST') {
          return jsonResp({ alert: PENDING_ALERT, created: true }, 201);
        }
        if (url.includes('/progress') && method === 'PATCH') {
          return jsonResp({
            ...PUBLISHED_ALERT,
            public_progress_status: 'WORK_IN_PROGRESS',
          });
        }
        return jsonResp([]);
      })
    );

    render(
      <MemoryRouter initialEntries={['/officer/civic-alerts']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Civic Alerts Command & Publication/i)).toBeInTheDocument();
    expect(screen.getByText(/Department Scope: D002/i)).toBeInTheDocument();
    // Officer MUST NOT see Supervisor-only Approve & Publish / Withdraw controls
    expect(screen.queryByRole('button', { name: /Approve & Publish/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw Alert/i })).not.toBeInTheDocument();

    // Post verified public progress on published alert
    fireEvent.click(screen.getByRole('button', { name: /Post Public Update/i }));
    fireEvent.change(screen.getByLabelText(/Verified Public Update Message/i), {
      target: { value: 'Repair crew isolated main feeder valve and began welding.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Publish Update/i }));

    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'PATCH' && c.url.includes('/api/civic-alerts/staff/alerts/ca-staff-002/progress')
        )
      ).toBe(true);
    });

    // Switch to Eligible Incidents tab and draft a new advisory
    fireEvent.click(screen.getByRole('tab', { name: /Eligible Incidents/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Draft Advisory/i }));
    fireEvent.click(screen.getByRole('button', { name: /Create Advisory Draft/i }));

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/civic-alerts/staff/drafts'))
      ).toBe(true);
    });
  });

  it('allows Department Supervisor and District Admin to approve, publish, and withdraw alerts', async () => {
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-sup');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({ role: 'SUPERVISOR', actorId: 'collector_admin' })
    );

    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ url, method });

        if (url.endsWith('/api/health')) {
          return jsonResp({ status: 'ok', auth_mode: 'production' });
        }
        if (url.includes('/api/civic-alerts/staff/alerts') && method === 'GET') {
          return jsonResp({
            items: [PENDING_ALERT],
            total: 1,
            limit: 50,
            offset: 0,
            has_more: false,
            department_scope: null,
          });
        }
        if (url.includes('/api/civic-alerts/staff/eligible-incidents')) {
          return jsonResp({ items: [], total: 0 });
        }
        if (url.includes('/approve') && method === 'POST') {
          return jsonResp({ ...PENDING_ALERT, lifecycle_status: 'PUBLISHED' });
        }
        if (url.includes('/withdraw') && method === 'POST') {
          return jsonResp({ ...PENDING_ALERT, lifecycle_status: 'WITHDRAWN' });
        }
        return jsonResp([]);
      })
    );

    render(
      <MemoryRouter initialEntries={['/admin/civic-alerts']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(await screen.findByText(/District-Wide Oversight/i)).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: /Approve & Publish/i }));
    fireEvent.click(screen.getByRole('button', { name: /Publish Public Alert/i }));

    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'POST' && c.url.includes('/api/civic-alerts/staff/alerts/ca-staff-001/approve')
        )
      ).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: /Withdraw Alert/i }));
    fireEvent.change(screen.getByLabelText(/Withdrawal Reason/i), {
      target: { value: 'Feeder pipe repair completed before dispatch.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Withdrawal/i }));

    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'POST' && c.url.includes('/api/civic-alerts/staff/alerts/ca-staff-001/withdraw')
        )
      ).toBe(true);
    });
  });
});
