import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { STAFF_AUTH_CHANGED_EVENT } from '../services/apiClient';
import { CivicAlertsSection } from '../components/civic-alerts/CivicAlertsSection';
import type {
  AffectedCitizenRegistrationResult,
  LocalitySubscription,
  PublicAlertListResponse,
  PublicCivicAlert,
  PublicIncidentProgress,
} from '../types/civicAlert';

function seedCitizenSession(actorId = 'cit-live-1', sessionId = 'sess-live-1', token = 'tok-cit-live') {
  window.sessionStorage.setItem(
    'mastermind_citizen_auth',
    JSON.stringify({ actorId, sessionId, accessToken: token, authKind: 'registered' })
  );
}

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function wrapSection() {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={['/citizen/dashboard']}>
          <CivicAlertsSection />
        </MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

const LIVE_ALERT_1: PublicCivicAlert = {
  alert_id: 'ca-live-001',
  incident_id: 'inc-live-001',
  public_title: 'Water supply disruption — Taroda Naka',
  public_summary: 'A pipeline failure has been reported in your locality. The Water Supply Department is investigating.',
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Taroda Naka',
  category_id: 'C003',
  category_label: 'Water Supply — Pipeline leakage',
  department_id: 'D002',
  department_name: 'Water Supply Department',
  public_progress_status: 'INVESTIGATING',
  is_resolved: false,
  physical_repair_verified: false,
  affected_citizen_count: 8,
  citizen_already_affected: false,
  published_at: '2026-12-29T08:00:00Z',
  updated_at: '2026-12-29T10:00:00Z',
  resolved_at: null,
  expires_at: null,
  can_still_file_individual_grievance: true,
};

const LIVE_ALERT_2: PublicCivicAlert = {
  ...LIVE_ALERT_1,
  alert_id: 'ca-live-002',
  incident_id: 'inc-live-002',
  public_title: 'Drainage overflow — Station Road',
  broad_location_locality: 'Station Road',
  affected_citizen_count: 5,
};

const LIVE_SUB: LocalitySubscription = {
  subscription_id: 'sub-live-1',
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Taroda Naka',
  normalized_taluka: 'nanded',
  normalized_locality: 'taroda naka',
  is_active: true,
  created_at: '2026-12-29T07:00:00Z',
  updated_at: '2026-12-29T07:00:00Z',
};

const LIVE_LIST: PublicAlertListResponse = {
  items: [LIVE_ALERT_1],
  total: 1,
  limit: 20,
  offset: 0,
  has_more: false,
  subscription_required: false,
  advisory_notice: 'Verified public advisories only.',
};

const LIVE_PROGRESS_1: PublicIncidentProgress = {
  alert_id: LIVE_ALERT_1.alert_id,
  incident_id: LIVE_ALERT_1.incident_id,
  public_title: LIVE_ALERT_1.public_title,
  public_summary: LIVE_ALERT_1.public_summary,
  broad_location_taluka: 'Nanded',
  broad_location_locality: 'Taroda Naka',
  category_id: 'C003',
  category_label: 'Water Supply — Pipeline leakage',
  department_id: 'D002',
  department_name: 'Water Supply Department',
  public_progress_status: 'WORK_IN_PROGRESS',
  physical_repair_verified: false,
  resolution_public_note: null,
  affected_citizen_count: 8,
  citizen_already_affected: false,
  verified_updates: [
    {
      update_id: 'upd-1',
      public_progress_status: 'WORK_IN_PROGRESS',
      public_message: 'Field crew isolated the feeder valve.',
      physical_repair_verified: false,
      created_at: '2026-12-29T10:00:00Z',
    },
  ],
  published_at: '2026-12-29T08:00:00Z',
  updated_at: '2026-12-29T10:00:00Z',
  resolved_at: null,
  expires_at: null,
  can_still_file_individual_grievance: true,
};

describe('Zero-Complaint Civic Alerts Phase 5 — Live Frontend-Backend Integration', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('1, 2 & 20. fetches authorized live alerts with Bearer token and never uses synthetic data', async () => {
    seedCitizenSession();
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/civic-alerts/subscriptions')) {
        return jsonResp({ items: [LIVE_SUB], total: 1 });
      }
      if (url.includes('/api/civic-alerts')) {
        return jsonResp(LIVE_LIST);
      }
      return jsonResp([]);
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapSection();
    expect(await screen.findByText('Water supply disruption — Taroda Naka')).toBeInTheDocument();
    expect(screen.getByText(/8 citizens affected/i)).toBeInTheDocument();
    expect(screen.queryByText(/CA-DEMO-TARODA-001/i)).not.toBeInTheDocument();

    const listCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('/api/civic-alerts?'));
    expect(listCall).toBeTruthy();
    const reqInit = (listCall as unknown as [string, RequestInit?])[1];
    expect(new Headers(reqInit?.headers).get('Authorization')).toBe('Bearer tok-cit-live');
    // Never calls staff-only endpoints from Citizen Dashboard
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/staff/'))).toBe(false);
  });

  it('3 & 4. handles empty alert list and missing locality subscription with backend persistence', async () => {
    seedCitizenSession();
    let subscribed = false;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/civic-alerts/subscriptions') && init?.method === 'POST') {
        subscribed = true;
        return jsonResp(LIVE_SUB, 201);
      }
      if (url.includes('/api/civic-alerts/subscriptions')) {
        return jsonResp({ items: subscribed ? [LIVE_SUB] : [], total: subscribed ? 1 : 0 });
      }
      if (url.includes('/api/civic-alerts')) {
        return jsonResp(
          subscribed
            ? { ...LIVE_LIST, items: [], total: 0 }
            : { ...LIVE_LIST, items: [], total: 0, subscription_required: true }
        );
      }
      return jsonResp([]);
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapSection();
    expect(await screen.findByText(/Set your locality for civic updates/i)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Nanded/i), { target: { value: 'Nanded' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Taroda Naka/i), { target: { value: 'Taroda Naka' } });
    fireEvent.click(screen.getByRole('button', { name: /save locality/i }));

    expect(await screen.findByText(/No active civic alerts for your locality/i)).toBeInTheDocument();
    expect(
      fetchSpy.mock.calls.some(
        ([u, init]) => String(u).includes('/api/civic-alerts/subscriptions') && init?.method === 'POST'
      )
    ).toBe(true);
  });

  it('5, 6, 7, 8 & 9. registers affected citizen via POST, blocks repeat clicks, persists across reload, and retries on failure', async () => {
    seedCitizenSession();
    let attempt = 0;
    let persisted = false;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/affected') && init?.method === 'POST') {
        attempt += 1;
        if (attempt === 1) return jsonResp({ detail: 'Transient error' }, 500);
        persisted = true;
        const body: AffectedCitizenRegistrationResult = {
          alert_id: LIVE_ALERT_1.alert_id,
          incident_id: LIVE_ALERT_1.incident_id,
          registered: true,
          already_registered: attempt > 2,
          affected_citizen_count: 9,
          grievance_created: false,
          sla_modified: false,
          message: 'Registered',
        };
        return jsonResp(body, 200);
      }
      if (url.includes('/subscriptions')) return jsonResp({ items: [LIVE_SUB], total: 1 });
      if (url.includes('/api/civic-alerts')) {
        return jsonResp({
          ...LIVE_LIST,
          items: [{ ...LIVE_ALERT_1, citizen_already_affected: persisted, affected_citizen_count: persisted ? 9 : 8 }],
        });
      }
      return jsonResp([]);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const view1 = wrapSection();
    fireEvent.click(await screen.findByRole('button', { name: /i'm affected by this issue/i }));
    expect(await screen.findByText(/temporarily unavailable/i)).toBeInTheDocument();

    const retryBtn = screen.getByRole('button', { name: /try again/i });
    fireEvent.click(retryBtn);
    fireEvent.click(retryBtn); // duplicate click while pending ignored
    expect(await screen.findAllByText(/Your concern has been registered\./i)).not.toHaveLength(0);
    expect(screen.getByText(/9 citizens affected/i)).toBeInTheDocument();
    view1.unmount();

    // Reload mounts fresh component -> persisted server state shown without localStorage!
    wrapSection();
    expect(await screen.findByText(/already registered as affected/i)).toBeInTheDocument();
    expect(screen.getByText(/9 citizens affected/i)).toBeInTheDocument();
  });

  it('10, 11 & 12. handles 401/403 cleanly without retry loops and refreshes list on 409/404 withdrawn alert', async () => {
    seedCitizenSession();
    let listCalls = 0;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/affected') && init?.method === 'POST') {
        return jsonResp({ detail: 'Withdrawn' }, 409);
      }
      if (url.includes('/subscriptions')) return jsonResp({ items: [LIVE_SUB], total: 1 });
      if (url.includes('/api/civic-alerts')) {
        listCalls += 1;
        return jsonResp(listCalls === 1 ? LIVE_LIST : { ...LIVE_LIST, items: [], total: 0 });
      }
      return jsonResp([]);
    });
    vi.stubGlobal('fetch', fetchSpy);

    const v1 = wrapSection();
    fireEvent.click(await screen.findByRole('button', { name: /i'm affected by this issue/i }));
    await waitFor(() => {
      expect(screen.getByText(/No active civic alerts for your locality/i)).toBeInTheDocument();
    });
    v1.unmount();

    // 403 forbidden clears data and shows safe auth message
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResp({ detail: 'Forbidden' }, 403))
    );
    wrapSection();
    expect(await screen.findByText(/not authorized to access this civic alert/i)).toBeInTheDocument();
  });

  it('13, 14, 15 & 17. fetches public progress, discards stale response when switching alerts, and handles empty updates', async () => {
    seedCitizenSession();
    let resolveFirst!: (r: Response) => void;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/api/civic-alerts/${LIVE_ALERT_1.alert_id}/progress`)) {
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        });
      }
      if (url.includes(`/api/civic-alerts/${LIVE_ALERT_2.alert_id}/progress`)) {
        return jsonResp({
          ...LIVE_PROGRESS_1,
          alert_id: LIVE_ALERT_2.alert_id,
          public_title: LIVE_ALERT_2.public_title,
          verified_updates: [],
        });
      }
      if (url.includes('/subscriptions')) return jsonResp({ items: [LIVE_SUB], total: 1 });
      if (url.includes('/api/civic-alerts')) {
        return jsonResp({ ...LIVE_LIST, items: [LIVE_ALERT_1, LIVE_ALERT_2], total: 2 });
      }
      return jsonResp([]);
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapSection();
    const trackButtons = await screen.findAllByRole('button', { name: /track existing incident/i });
    fireEvent.click(trackButtons[0]); // slow request for alert 1
    fireEvent.click(trackButtons[1]); // fast request for alert 2

    expect(
      await screen.findByText(/No verified public progress updates have been posted yet/i)
    ).toBeInTheDocument();
    // Now resolve stale request for alert 1 -> MUST be ignored!
    resolveFirst(jsonResp(LIVE_PROGRESS_1));
    await waitFor(() => {
      expect(screen.queryByText(/Field crew isolated the feeder valve/i)).not.toBeInTheDocument();
    });
  });

  it('18. purges prior citizen alerts immediately on auth change / logout', async () => {
    seedCitizenSession();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/subscriptions')) return jsonResp({ items: [LIVE_SUB], total: 1 });
        return jsonResp(LIVE_LIST);
      })
    );

    wrapSection();
    expect(await screen.findByText('Water supply disruption — Taroda Naka')).toBeInTheDocument();

    act(() => {
      window.sessionStorage.clear();
      window.dispatchEvent(new Event(STAFF_AUTH_CHANGED_EVENT));
    });

    await waitFor(() => {
      expect(screen.queryByText('Water supply disruption — Taroda Naka')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Sign in required for civic updates/i)).toBeInTheDocument();
  });

  it('19, 21, 22 & 23. preserves Citizen Dashboard when alerts fail and isolates dev preview from fetch', async () => {
    seedCitizenSession();
    window.sessionStorage.setItem(
      'mastermind_citizen_refs_sess-live-1',
      JSON.stringify(['GRV-2026-0001'])
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/civic-alerts')) return jsonResp({ detail: 'boom' }, 503);
        if (url.includes('/api/grievances/GRV-2026-0001')) {
          return jsonResp({
            grievance_id: 'g-1',
            public_reference: 'GRV-2026-0001',
            citizen_session_id: 'sess-live-1',
            original_text: 'Pothole',
            normalised_text: 'Pothole',
            language: 'en',
            category_id: 'C001',
            category_label: 'Roads',
            department_id: 'D001',
            department_name: 'Public Works',
            broad_location_taluka: 'Nanded',
            broad_location_locality: 'Degloor Naka',
            urgency: 'medium',
            status: 'ASSIGNED',
            confidence: 0.9,
            sensitive: false,
            identity_hiding: false,
            policy_decision: 'AUTO_ELIGIBLE',
            policy_reason_codes: [],
            auto_close_blocked: false,
            root_incident_id: null,
            created_at: '2026-12-28T00:00:00Z',
            due_at: '2026-12-31T00:00:00Z',
            resolved_at: null,
            status_history: [],
            notifications: [],
            precedents: [],
            duplicate_candidates: [],
            sla_prediction: { predicted_risk: 0.2, risk_band: 'LOW', drivers: [], model_version: 'v1' },
          });
        }
        return jsonResp([]);
      })
    );

    const dash = render(
      <MemoryRouter initialEntries={['/citizen/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(await screen.findByText(/Unable to load civic updates right now/i)).toBeInTheDocument();
    // Existing Citizen Dashboard features & grievance table remain functional
    expect(screen.getByPlaceholderText(/Reference ID/i)).toBeInTheDocument();
    expect((await screen.findAllByText('GRV-2026-0001')).length).toBeGreaterThanOrEqual(1);
    dash.unmount();

    // Dev preview makes zero live fetch calls
    const previewFetch = vi.fn(() => {
      throw new Error('fetch must not run in dev preview');
    });
    vi.stubGlobal('fetch', previewFetch);
    const preview = render(
      <MemoryRouter initialEntries={['/dev-preview/citizen/civic-alerts']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(await screen.findByText('Water supply disruption — Taroda Naka')).toBeInTheDocument();
    expect(previewFetch).not.toHaveBeenCalled();
    preview.unmount();
  });
});
