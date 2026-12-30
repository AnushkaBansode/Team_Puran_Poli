import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { RecurringHotspotsView } from '../components/recurrence/RecurringHotspotsView';
import {
  RECURRENCE_PREVIEW_ANALYSIS,
  RECURRENCE_PREVIEW_DETAILS,
  RECURRENCE_PREVIEW_LIST,
} from '../components/recurrence/recurrencePreviewFixtures';
import { RecurringHotspotsPage } from '../pages/shared/RecurringHotspotsPage';
import type { HotspotFilterValues } from '../types/recurrence';

const DEFAULT_FILTERS: HotspotFilterValues = {
  localityQuery: '',
  categoryId: '',
  departmentId: '',
  lookbackDays: '1095',
  status: '',
  includeNonRecurring: false,
};

function wrap(ui: React.ReactElement, initialRoute = '/') {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

describe('Extension 6 Phase 4 — Recurring Hotspots Frontend', () => {
  it('renders supported KPI summary metrics and hotspot list cleanly', () => {
    const onSelect = vi.fn();
    wrap(
      <RecurringHotspotsView
        portal="admin"
        listData={RECURRENCE_PREVIEW_LIST}
        selectedHotspot={null}
        analysis={null}
        analysisState="idle"
        filters={DEFAULT_FILTERS}
        onFilterChange={vi.fn()}
        onSelectHotspot={onSelect}
        onClearSelection={vi.fn()}
      />
    );

    expect(
      screen.getByRole('heading', { name: /recurring hotspots & possible root causes/i })
    ).toBeInTheDocument();
    expect(screen.getAllByText('Recurring Hotspots').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Distinct Incidents')).toBeInTheDocument();
    expect(screen.getAllByText('Prior Resolutions').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Related-Category Links')).toBeInTheDocument();

    expect(screen.getByText('Canal Road (Synthetic Demo)')).toBeInTheDocument();
    // Single-incident cluster hidden until user toggles includeNonRecurring
    expect(screen.queryByText('Sector East (Synthetic Demo)')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /inspect evidence/i }));
    expect(onSelect).toHaveBeenCalledWith('HS-DEMO00000001');
  });

  it('distinguishes single-incident duplicate bursts from post-repair recurring hotspots in timeline', () => {
    const recurring = RECURRENCE_PREVIEW_DETAILS['HS-DEMO00000001'];
    const view1 = wrap(
      <RecurringHotspotsView
        portal="admin"
        listData={RECURRENCE_PREVIEW_LIST}
        selectedHotspot={recurring}
        analysis={null}
        analysisState="idle"
        filters={DEFAULT_FILTERS}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    expect(screen.getByText(/DEMO-REC-001/)).toBeInTheDocument();
    expect(screen.getByText(/DEMO-REC-003/)).toBeInTheDocument();
    expect(screen.getByText(/DEMO-REC-004/)).toBeInTheDocument();
    expect(screen.getByText(/2 reports \(1 same-incident duplicate\(s\)\)/i)).toBeInTheDocument();
    expect(screen.getByText(/34/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Physical repair not independently verified/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Potential Cross-Category Associations/i)).toBeInTheDocument();
    expect(screen.getByText(/DEMO-RD-011/)).toBeInTheDocument();
    view1.unmount();

    const single = RECURRENCE_PREVIEW_DETAILS['HS-DEMO00000002'];
    wrap(
      <RecurringHotspotsView
        portal="admin"
        listData={RECURRENCE_PREVIEW_LIST}
        selectedHotspot={single}
        analysis={null}
        analysisState="idle"
        filters={{ ...DEFAULT_FILTERS, includeNonRecurring: true }}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    expect(screen.getAllByText(/Single Incident Burst/i).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(/Multiple reports belonging to one unresolved incident/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Returned after prior resolution/i)).not.toBeInTheDocument();
  });

  it('renders structured AI recommendations, blocked fabricated refs, uncertainty, and advisory-only notice', () => {
    const onAnalyze = vi.fn();
    const recurring = RECURRENCE_PREVIEW_DETAILS['HS-DEMO00000001'];
    wrap(
      <RecurringHotspotsView
        portal="admin"
        listData={RECURRENCE_PREVIEW_LIST}
        selectedHotspot={recurring}
        analysis={{
          ...RECURRENCE_PREVIEW_ANALYSIS,
          rejected_fabricated_refs: ['GRV-FAKE-999'],
        }}
        analysisState="success"
        filters={DEFAULT_FILTERS}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
        onAnalyze={onAnalyze}
      />
    );

    expect(screen.getByText(/Gemini Structured Output/i)).toBeInTheDocument();
    expect(screen.getByText(/Unconfirmed hypothesis/i)).toBeInTheDocument();
    expect(screen.getByText(/GRV-FAKE-999/)).toBeInTheDocument();
    expect(screen.getByText(/No ticket status changed, reassigned, closed, or dispatched automatically/i)).toBeInTheDocument();
    // Ensure no fake approval/dispatch buttons exist in Phase 4
    expect(screen.queryByRole('button', { name: /approve inspection/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /dispatch crew/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /re-run analysis/i }));
    expect(onAnalyze).toHaveBeenCalledWith('HS-DEMO00000001');
  });

  it('renders degraded AI fallback, loading, empty, error, and unauthorized states cleanly', () => {
    const recurring = RECURRENCE_PREVIEW_DETAILS['HS-DEMO00000001'];
    const vDegraded = wrap(
      <RecurringHotspotsView
        portal="admin"
        listData={RECURRENCE_PREVIEW_LIST}
        selectedHotspot={recurring}
        analysis={{
          ...RECURRENCE_PREVIEW_ANALYSIS,
          analysis_status: 'DEGRADED_FALLBACK',
          analysis_source: 'DETERMINISTIC_FALLBACK',
          ai_available: false,
          degraded_reason: 'gemini_timeout',
        }}
        analysisState="degraded"
        filters={DEFAULT_FILTERS}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );
    expect(screen.getByText(/AI analysis unavailable — showing evidence-grounded fallback/i)).toBeInTheDocument();
    expect(screen.getByText(/Reason: gemini_timeout/i)).toBeInTheDocument();
    vDegraded.unmount();

    const vEmpty = wrap(
      <RecurringHotspotsView
        portal="admin"
        listData={{ ...RECURRENCE_PREVIEW_LIST, items: [], recurring_count: 0, total_matching: 0 }}
        selectedHotspot={null}
        analysis={null}
        analysisState="idle"
        filters={DEFAULT_FILTERS}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );
    expect(screen.getByText(/No hotspot records available/i)).toBeInTheDocument();
    vEmpty.unmount();

    const vErr = wrap(
      <RecurringHotspotsView
        portal="department"
        listData={null}
        selectedHotspot={null}
        analysis={null}
        analysisState="idle"
        error="Backend unavailable"
        filters={DEFAULT_FILTERS}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );
    expect(screen.getByText('Backend unavailable')).toBeInTheDocument();
    vErr.unmount();

    const vUnauth = wrap(
      <RecurringHotspotsView
        portal="admin"
        listData={null}
        selectedHotspot={null}
        analysis={null}
        analysisState="idle"
        isUnauthorized
        filters={DEFAULT_FILTERS}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );
    expect(
      screen.getByText(/limited to authorized Collector\/Admin and Department Supervisor accounts/i)
    ).toBeInTheDocument();
    vUnauth.unmount();
  });

  it('hides unrestricted department dropdown for department-scoped users and never renders sensitive PII', () => {
    const recurring = RECURRENCE_PREVIEW_DETAILS['HS-DEMO00000001'];
    wrap(
      <RecurringHotspotsView
        portal="department"
        listData={RECURRENCE_PREVIEW_LIST}
        selectedHotspot={recurring}
        analysis={null}
        analysisState="idle"
        isDepartmentLocked
        lockedDepartmentId="D002"
        filters={{ ...DEFAULT_FILTERS, departmentId: 'D002' }}
        onFilterChange={vi.fn()}
        onSelectHotspot={vi.fn()}
        onClearSelection={vi.fn()}
      />
    );

    expect(screen.queryByRole('combobox', { name: /filter by department/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Department Scope: D002/i)).toBeInTheDocument();
    expect(screen.queryByText(/citizen_session_id/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/child protection/i)).not.toBeInTheDocument();
  });

  it('enforces authorization without fabricated data or awaiting-integration banner in production mode', () => {
    window.sessionStorage.clear();
    wrap(<RecurringHotspotsPage portal="admin" />);
    expect(screen.queryByText(/Awaiting Phase 5 Live API Integration/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/DEMO-REC-001/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/limited to authorized Collector\/Admin and Department Supervisor accounts/i)
    ).toBeInTheDocument();
  });

  it('exposes Recurring Hotspots navigation ONLY in Admin and Department portals', () => {
    window.sessionStorage.clear();
    const adminPreview = render(
      <MemoryRouter initialEntries={['/dev-preview/admin/recurring-hotspots']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: /recurring hotspots/i })).toBeInTheDocument();
    adminPreview.unmount();

    const deptPreview = render(
      <MemoryRouter initialEntries={['/dev-preview/department/recurring-hotspots']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: /recurring hotspots/i })).toBeInTheDocument();
    deptPreview.unmount();

    const officerPreview = render(
      <MemoryRouter initialEntries={['/dev-preview/officer/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: /recurring hotspots/i })).not.toBeInTheDocument();
    officerPreview.unmount();

    const reviewPreview = render(
      <MemoryRouter initialEntries={['/dev-preview/human-review/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: /recurring hotspots/i })).not.toBeInTheDocument();
    reviewPreview.unmount();

    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-vis', sessionId: 'sess-vis', accessToken: 'tok-vis' })
    );
    const citizenView = render(
      <MemoryRouter initialEntries={['/citizen/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: /recurring hotspots/i })).not.toBeInTheDocument();
    citizenView.unmount();
    window.sessionStorage.clear();
  });
});
