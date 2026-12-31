import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { LanguageProvider, useLanguage } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { CivicAlertsSection } from '../components/civic-alerts/CivicAlertsSection';
import {
  SYNTHETIC_ALERT_ALREADY,
  SYNTHETIC_ALERT_ROAD,
  SYNTHETIC_ALERT_WATER,
  SYNTHETIC_PROGRESS_WATER,
} from '../components/civic-alerts/civicAlertPreviewFixtures';
import type { CivicAlertDataProvider, PublicAlertListResponse } from '../types/civicAlert';

function wrap(ui: React.ReactElement, initialRoute = '/citizen/dashboard') {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

function makeProvider(overrides: Partial<CivicAlertDataProvider> = {}): CivicAlertDataProvider {
  return {
    listAlerts: vi.fn(async () => ({
      items: [SYNTHETIC_ALERT_WATER],
      total: 1,
      limit: 20,
      offset: 0,
      has_more: false,
      subscription_required: false,
      advisory_notice: 'Verified only',
    })),
    registerAffected: vi.fn(async (alertId: string) => ({
      alert_id: alertId,
      incident_id: SYNTHETIC_ALERT_WATER.incident_id,
      registered: true,
      already_registered: false,
      affected_citizen_count: 15,
      grievance_created: false as const,
      sla_modified: false as const,
      message: 'Registered',
    })),
    getProgress: vi.fn(async () => SYNTHETIC_PROGRESS_WATER),
    ...overrides,
  };
}

function LangSwitcherHarness({ children }: { children: React.ReactNode }) {
  const { setLanguage } = useLanguage();
  return (
    <>
      <button type="button" onClick={() => setLanguage('hi')}>
        Switch HI
      </button>
      <button type="button" onClick={() => setLanguage('mr')}>
        Switch MR
      </button>
      {children}
    </>
  );
}

describe('Zero-Complaint Civic Alerts Phase 4 Frontend', () => {
  afterEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('1 & 2. renders single and multiple civic alerts with all required public fields', async () => {
    const provider = makeProvider({
      listAlerts: vi.fn(async () => ({
        items: [SYNTHETIC_ALERT_WATER, SYNTHETIC_ALERT_ROAD],
        total: 2,
        limit: 20,
        offset: 0,
        has_more: false,
        subscription_required: false,
        advisory_notice: 'Verified only',
      })),
    });
    wrap(<CivicAlertsSection dataProvider={provider} />);

    expect(await screen.findByText('Water supply disruption — Taroda Naka')).toBeInTheDocument();
    expect(screen.getByText('Road repair work — Cidco Main Road')).toBeInTheDocument();
    expect(screen.getByText('Water Supply Department')).toBeInTheDocument();
    expect(screen.getByText('Investigation in progress')).toBeInTheDocument();
    expect(screen.getByText('Work in progress')).toBeInTheDocument();
  });

  it('3, 4 & 6. handles pending registration state, prevents duplicate clicks, and shows success confirmation', async () => {
    let resolveReg!: () => void;
    const registerMock = vi.fn(
      () =>
        new Promise<{
          alert_id: string;
          incident_id: string | null;
          registered: boolean;
          already_registered: boolean;
          affected_citizen_count: number;
          grievance_created: false;
          sla_modified: false;
          message: string;
        }>((resolve) => {
          resolveReg = () =>
            resolve({
              alert_id: SYNTHETIC_ALERT_WATER.alert_id,
              incident_id: SYNTHETIC_ALERT_WATER.incident_id,
              registered: true,
              already_registered: false,
              affected_citizen_count: 15,
              grievance_created: false,
              sla_modified: false,
              message: 'ok',
            });
        })
    );
    const provider = makeProvider({ registerAffected: registerMock });
    wrap(<CivicAlertsSection dataProvider={provider} />);

    const btn = await screen.findByRole('button', { name: /i'm affected by this issue/i });
    fireEvent.click(btn);
    fireEvent.click(btn); // second click while pending must be ignored

    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /registering/i })).toBeDisabled();

    resolveReg();
    expect(await screen.findAllByText(/Your concern has been registered\./i)).not.toHaveLength(0);
    expect(screen.getByText(/15 citizens affected/i)).toBeInTheDocument();
  });

  it('5. renders already-registered state cleanly', async () => {
    const provider = makeProvider({
      listAlerts: vi.fn(async () => ({
        items: [SYNTHETIC_ALERT_ALREADY],
        total: 1,
        limit: 20,
        offset: 0,
        has_more: false,
        subscription_required: false,
        advisory_notice: 'ok',
      })),
    });
    wrap(<CivicAlertsSection dataProvider={provider} />);
    expect(await screen.findByText(/already registered as affected/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /i'm affected by this issue/i })).not.toBeInTheDocument();
  });

  it('7. shows registration failure error and allows retry', async () => {
    const registerAffected = vi
      .fn()
      .mockRejectedValueOnce(new Error('Temporary network issue'))
      .mockResolvedValueOnce({
        alert_id: SYNTHETIC_ALERT_WATER.alert_id,
        incident_id: SYNTHETIC_ALERT_WATER.incident_id,
        registered: true,
        already_registered: false,
        affected_citizen_count: 15,
        grievance_created: false,
        sla_modified: false,
        message: 'ok',
      });
    const provider = makeProvider({ registerAffected });
    wrap(<CivicAlertsSection dataProvider={provider} />);

    fireEvent.click(await screen.findByRole('button', { name: /i'm affected by this issue/i }));
    expect(await screen.findByText(/Temporary network issue/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findAllByText(/Your concern has been registered\./i)).not.toHaveLength(0);
    expect(registerAffected).toHaveBeenCalledTimes(2);
  });

  it('8, 9 & 18. opens accessible incident progress modal and handles missing updates gracefully', async () => {
    const provider = makeProvider({
      getProgress: vi.fn(async () => ({ ...SYNTHETIC_PROGRESS_WATER, verified_updates: [] })),
    });
    wrap(<CivicAlertsSection dataProvider={provider} />);

    fireEvent.click(await screen.findByRole('button', { name: /track existing incident/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(
      screen.getByText(/No verified public progress updates have been posted yet/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/does not confirm independent physical repair verification/i)
    ).toBeInTheDocument();

    // Escape closes dialog cleanly
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('10, 11, 12, 13 & 14. handles loading, empty, error, auth error, and expired/withdrawn states', async () => {
    // Loading
    const pendingProvider = makeProvider({
      listAlerts: vi.fn(() => new Promise<PublicAlertListResponse>(() => undefined)),
    });
    const vLoad = wrap(<CivicAlertsSection dataProvider={pendingProvider} />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    vLoad.unmount();

    // Empty
    const emptyProvider = makeProvider({
      listAlerts: vi.fn(async () => ({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
        has_more: false,
        subscription_required: false,
        advisory_notice: 'ok',
      })),
    });
    const vEmpty = wrap(<CivicAlertsSection dataProvider={emptyProvider} />);
    expect(await screen.findByText(/No active civic alerts for your locality/i)).toBeInTheDocument();
    vEmpty.unmount();

    // API Error
    const errProvider = makeProvider({
      listAlerts: vi.fn(async () => {
        throw new Error('Backend 500 error');
      }),
    });
    const vErr = wrap(<CivicAlertsSection dataProvider={errProvider} />);
    expect(await screen.findByText(/Backend 500 error/i)).toBeInTheDocument();
    vErr.unmount();

    // Unauthorized
    const authProvider = makeProvider({
      listAlerts: vi.fn(async () => {
        throw { status: 401, message: 'Session expired', isAuthError: true };
      }),
    });
    const vAuth = wrap(<CivicAlertsSection dataProvider={authProvider} />);
    expect(await screen.findByText(/Sign in required for civic updates/i)).toBeInTheDocument();
    vAuth.unmount();

    // Withdrawn alert (no active affected button)
    const wdProvider = makeProvider({
      listAlerts: vi.fn(async () => ({
        items: [{ ...SYNTHETIC_ALERT_WATER, public_progress_status: 'WITHDRAWN' as const }],
        total: 1,
        limit: 20,
        offset: 0,
        has_more: false,
        subscription_required: false,
        advisory_notice: 'ok',
      })),
    });
    wrap(<CivicAlertsSection dataProvider={wdProvider} />);
    expect(await screen.findByText('Withdrawn')).toBeInTheDocument();
    expect(screen.getByText('No longer active')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /i'm affected by this issue/i })).not.toBeInTheDocument();
  });

  it('15. shows inline locality subscription form when backend requests subscription', async () => {
    const subscribeLocality = vi.fn(async (p: { taluka: string; locality: string }) => ({
      subscription_id: 'sub-1',
      broad_location_taluka: p.taluka,
      broad_location_locality: p.locality,
      normalized_taluka: p.taluka.toLowerCase(),
      normalized_locality: p.locality.toLowerCase(),
      is_active: true,
      created_at: '2026-12-29T00:00:00Z',
      updated_at: '2026-12-29T00:00:00Z',
    }));
    const provider = makeProvider({
      listAlerts: vi.fn(async () => ({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
        has_more: false,
        subscription_required: true,
        advisory_notice: 'ok',
      })),
      subscribeLocality,
    });
    wrap(<CivicAlertsSection dataProvider={provider} />);

    expect(await screen.findByText(/Set your locality for civic updates/i)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Nanded/i), { target: { value: 'Nanded' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Taroda Naka/i), {
      target: { value: 'Taroda Naka' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save locality/i }));

    await waitFor(() => {
      expect(subscribeLocality).toHaveBeenCalledWith({ taluka: 'Nanded', locality: 'Taroda Naka' });
    });
  });

  it('16. unauthenticated production default requires citizen sign-in with ZERO fabricated alerts', () => {
    window.sessionStorage.clear();
    const fetchSpy = vi.fn(() => {
      throw new Error('fetch must not fire without active citizen session');
    });
    vi.stubGlobal('fetch', fetchSpy);
    wrap(<CivicAlertsSection />);
    expect(screen.getByText(/Sign in required for civic updates/i)).toBeInTheDocument();
    expect(screen.queryByText(/Taroda Naka/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/CA-DEMO-TARODA-001/i)).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('17. translates static labels cleanly across English, Hindi, and Marathi', async () => {
    const provider = makeProvider();
    wrap(
      <LangSwitcherHarness>
        <CivicAlertsSection dataProvider={provider} />
      </LangSwitcherHarness>
    );
    expect(await screen.findByText('Important Civic Update')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch HI' }));
    expect(await screen.findByText('महत्वपूर्ण नागरिक सूचना')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch MR' }));
    expect(await screen.findByText('महत्त्वाची नागरी सूचना')).toBeInTheDocument();
  });

  it('19, 20 & 21. appears on Citizen Dashboard only, preserves existing features, and isolates dev preview', async () => {
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-vis', sessionId: 'sess-vis', accessToken: 'tok-vis' })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    );

    const citizenView = render(
      <MemoryRouter initialEntries={['/citizen/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(await screen.findByText(/Important Civic Update/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Reference ID/i)).toBeInTheDocument();
    citizenView.unmount();

    // Staff dashboards do NOT include Civic Alerts section
    for (const route of [
      '/dev-preview/officer/dashboard',
      '/dev-preview/department/dashboard',
      '/dev-preview/human-review/dashboard',
      '/dev-preview/admin/dashboard',
    ]) {
      const v = render(
        <MemoryRouter initialEntries={[route]}>
          <AppRoutes />
        </MemoryRouter>
      );
      expect(screen.queryByText(/Important Civic Update/i)).not.toBeInTheDocument();
      v.unmount();
    }

    // Dev preview renders synthetic fixtures cleanly without calling live fetch
    const fetchMock = vi.fn(() => {
      throw new Error('fetch must not be called on dev preview');
    });
    vi.stubGlobal('fetch', fetchMock);
    const prev = render(
      <MemoryRouter initialEntries={['/dev-preview/citizen/civic-alerts']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(await screen.findByText('Water supply disruption — Taroda Naka')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    prev.unmount();
  });
});
