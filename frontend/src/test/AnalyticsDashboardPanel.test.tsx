import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { AnalyticsDashboardPanel } from '../components/analytics/AnalyticsDashboardPanel';
import {
  buildPreviewExportBundle,
  PREVIEW_EMPTY_SUMMARY,
  PREVIEW_LIVE_SUMMARY,
  PREVIEW_SUPPRESSED_SUMMARY,
  PREVIEW_SYNTHETIC_SUMMARY,
} from '../dev/analyticsPreviewFixtures';
import { ApiError } from '../services/apiClient';
import {
  buildAnalyticsQueryString,
  type AnalyticsServiceClient,
} from '../services/analyticsService';
import { EMPTY_ANALYTICS_FILTERS } from '../types/analytics';
import {
  buildExportFilename,
  escapeCsvCell,
  neutralizeFormulaCell,
  serializeExportBundleToCsv,
  serializeExportTableToCsv,
} from '../utils/analyticsCsv';

function renderWithProviders(
  client: AnalyticsServiceClient,
  extraProps: Partial<Parameters<typeof AnalyticsDashboardPanel>[0]> = {}
) {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <AnalyticsDashboardPanel client={client} {...extraProps} />
      </LanguageProvider>
    </ThemeProvider>
  );
}

describe('AnalyticsDashboardPanel', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('builds safe query strings without server-controlled privacy parameters', () => {
    const qs = buildAnalyticsQueryString({
      ...EMPTY_ANALYTICS_FILTERS,
      dataset: 'live',
      date_from: '2026-07-01',
      date_to: '2026-12-31',
      department_id: 'D001',
      taluka: 'Nanded',
      status: 'SUBMITTED',
    });
    expect(qs).toContain('dataset=live');
    expect(qs).toContain('date_from=2026-07-01');
    expect(qs).toContain('department_id=D001');
    expect(qs).toContain('taluka=Nanded');
    expect(qs).toContain('status=SUBMITTED');
    expect(qs).not.toContain('min_group_size');
    expect(qs).not.toContain('enforced_department_id');
  });

  it('neutralizes CSV formula injection and preserves null suppressed cells without coercing to 0', () => {
    expect(neutralizeFormulaCell('=CMD|calc')).toBe("'=CMD|calc");
    expect(neutralizeFormulaCell('+1+1')).toBe("'+1+1");
    expect(neutralizeFormulaCell('-2+3')).toBe("'-2+3");
    expect(neutralizeFormulaCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
    expect(escapeCsvCell('Protected, "Masked"')).toBe('"Protected, ""Masked"""');
    expect(escapeCsvCell(0)).toBe('0');

    const bundle = buildPreviewExportBundle(PREVIEW_SUPPRESSED_SUMMARY);
    const locCsv = serializeExportTableToCsv(bundle.tables.localities);
    expect(locCsv).toContain('# data_source: LIVE');
    expect(locCsv).toContain('# timezone: Asia/Kolkata');
    expect(locCsv).toContain('Protected (Identity Masked),Protected (Identity Masked),<5,,,,,,true,false,true');
    // Ensure suppressed numeric counts stay empty, NOT 0
    expect(locCsv).not.toContain(',<5,0,');

    const fullCsv = serializeExportBundleToCsv({
      ...bundle,
      tables: {
        ...bundle.tables,
        summary: {
          ...bundle.tables.summary,
          rows: [{ metric: '=1+1', value: '<5', suppressed: true }],
        },
      },
    });
    expect(fullCsv).toContain("'=1+1,<5,true");
    expect(fullCsv).toContain('# min_group_size: 5');
  });

  it('renders executive KPIs, separate overdue vs predicted risk, charts, tables, and zero-case departments', async () => {
    const client: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue(PREVIEW_LIVE_SUMMARY),
      fetchExportBundle: vi.fn().mockResolvedValue(buildPreviewExportBundle(PREVIEW_LIVE_SUMMARY)),
    };

    renderWithProviders(client);

    await waitFor(() => {
      expect(screen.getAllByText('148').length).toBeGreaterThanOrEqual(2);
    });

    // Live badge & separated SLA metrics (scoped to KPI strip)
    const kpiRegion = screen.getByLabelText('Key grievance performance indicators');
    expect(screen.getByText('Live Operational Data', { selector: 'span' })).toBeInTheDocument();
    expect(within(kpiRegion).getByText('Confirmed Overdue')).toBeInTheDocument();
    expect(within(kpiRegion).getByText('Actual Breach')).toBeInTheDocument();
    expect(within(kpiRegion).getByText('Predicted At-Risk')).toBeInTheDocument();
    expect(within(kpiRegion).getByText('Advisory ML · Non-Overdue')).toBeInTheDocument();
    expect(within(kpiRegion).getByText('9')).toBeInTheDocument(); // confirmed overdue open
    expect(within(kpiRegion).getByText('14')).toBeInTheDocument(); // predicted at risk non-overdue

    // Zero-case department D009 preserved & Other status chip shown
    const deptSection = screen.getByText('Department Workload & Status Breakdown').closest('section')!;
    expect(within(deptSection).getByText(/Women & Child Development/)).toBeInTheDocument();
    expect(screen.getByText(/Other statuses: 2/)).toBeInTheDocument();

    // Switch Monthly Trends to Table view
    const trendSection = screen.getByText('Monthly Submissions & Resolutions').closest('section')!;
    fireEvent.click(within(trendSection).getByRole('button', { name: 'Table' }));
    expect(within(trendSection).getByText('2026-10')).toBeInTheDocument();

    // Switch Geographic Distribution to Locality tab
    const geoSection = screen.getByText('Geographic Distribution').closest('section')!;
    fireEvent.click(within(geoSection).getByRole('button', { name: 'Locality' }));
    expect(within(geoSection).getByText('Nanded · Taroda Naka')).toBeInTheDocument();
    expect(within(geoSection).getByText('<5')).toBeInTheDocument();
  });

  it(
    'validates date range, applies shared filters, switches datasets, and resets cleanly',
    { timeout: 10000 }, // Narrow timeout override: runs ~2.8s isolated, hits ~5.4s under 5-file parallel load
    async () => {
      const fetchSummary = vi.fn().mockImplementation(async (filters) =>
        filters.dataset === 'synthetic_history' ? PREVIEW_SYNTHETIC_SUMMARY : PREVIEW_LIVE_SUMMARY
      );
      const client: AnalyticsServiceClient = {
        fetchSummary,
        fetchExportBundle: vi.fn().mockResolvedValue(buildPreviewExportBundle(PREVIEW_LIVE_SUMMARY)),
      };

      renderWithProviders(client);
      await waitFor(() => expect(fetchSummary).toHaveBeenCalledTimes(1));

      // Invalid date range blocks API call
      fireEvent.change(screen.getByLabelText('From Date'), { target: { value: '2026-12-20' } });
      expect(
        screen.getByText('Filter selections changed — click Apply Filters to update results.')
      ).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('To Date'), { target: { value: '2026-12-01' } });
      fireEvent.click(screen.getByRole('button', { name: 'Apply Filters' }));
      expect(screen.getByRole('alert')).toHaveTextContent('From Date must be on or before To Date.');
      expect(fetchSummary).toHaveBeenCalledTimes(1);

      // Valid filters + dataset switch
      fireEvent.change(screen.getByLabelText('From Date'), { target: { value: '2026-07-01' } });
      fireEvent.change(screen.getByLabelText('To Date'), { target: { value: '2026-12-31' } });
      fireEvent.click(screen.getByRole('button', { name: 'Synthetic Archive (Demo)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Apply Filters' }));

      await waitFor(() => {
        expect(fetchSummary).toHaveBeenCalledTimes(2);
      });
      expect(fetchSummary).toHaveBeenLastCalledWith(
        expect.objectContaining({
          dataset: 'synthetic_history',
          date_from: '2026-07-01',
          date_to: '2026-12-31',
        }),
        expect.anything()
      );
      expect(
        screen.getByText(/Viewing synthetic test data \(SYNTHETIC_DEMO\)/)
      ).toBeInTheDocument();
      expect(screen.getAllByText('Not Available (historical archive)').length).toBeGreaterThanOrEqual(1);
      const kpiRegionSyn = screen.getByLabelText('Key grievance performance indicators');
      expect(within(kpiRegionSyn).getByText('Resolved Past SLA')).toBeInTheDocument();
      expect(within(kpiRegionSyn).getByText('Historical SLA')).toBeInTheDocument();
      expect(within(kpiRegionSyn).queryByText('Confirmed Overdue')).not.toBeInTheDocument();
      expect(within(kpiRegionSyn).getByText(/18 within SLA/)).toBeInTheDocument();

      // Reset returns to live empty filters
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
      await waitFor(() => {
        expect(fetchSummary).toHaveBeenCalledTimes(3);
      });
      expect(fetchSummary).toHaveBeenLastCalledWith(EMPTY_ANALYTICS_FILTERS, expect.anything());
    });

  it('exports aggregate CSV using /api/analytics/export-bundle with metadata and suppression', async () => {
    const fetchExportBundle = vi
      .fn()
      .mockResolvedValue(buildPreviewExportBundle(PREVIEW_SUPPRESSED_SUMMARY));
    const onCsvExported = vi.fn();
    const client: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue(PREVIEW_SUPPRESSED_SUMMARY),
      fetchExportBundle,
    };

    renderWithProviders(client, { onCsvExported });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Export CSV' })).not.toBeDisabled()
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Complete Report (All Sections)' }));

    await waitFor(() => {
      expect(fetchExportBundle).toHaveBeenCalledTimes(1);
      expect(onCsvExported).toHaveBeenCalledTimes(1);
    });

    const [filename, csv] = onCsvExported.mock.calls[0];
    expect(filename).toMatch(/^mastermind-analytics-live-all-.*\.csv$/);
    expect(csv).toContain('# data_source: LIVE');
    expect(csv).toContain('# min_group_size: 5');
    expect(csv).toContain('Protected (Identity Masked)');
    expect(screen.getByText(new RegExp(filename))).toBeInTheDocument();
  });

  it('reconciles live-format preview fixture totals, SLA buckets, and full department CSV columns', () => {
    const live = PREVIEW_LIVE_SUMMARY;
    const bundle = buildPreviewExportBundle(live);

    // Applied date filters match default "All Available Dates" UI state
    expect(live.applied_filters.date_from).toBeNull();
    expect(live.applied_filters.date_to).toBeNull();

    // Status, department, category, and monthly submission totals all equal 148
    expect(live.status_summary.exact_statuses.reduce((s, x) => s + (x.count ?? 0), 0)).toBe(148);
    expect(live.department_stats.reduce((s, d) => s + (d.total_count ?? 0), 0)).toBe(148);
    expect(live.category_distribution.reduce((s, c) => s + (c.count ?? 0), 0)).toBe(148);
    expect(live.category_distribution.reduce((s, c) => s + (c.pending_count ?? 0), 0)).toBe(61);
    expect(live.category_distribution.reduce((s, c) => s + (c.resolved_count ?? 0), 0)).toBe(85);
    expect(live.category_distribution.reduce((s, c) => s + (c.other_count ?? 0), 0)).toBe(2);
    expect(live.monthly_trends.reduce((s, m) => s + (m.submissions ?? 0), 0)).toBe(148);

    // Visible taluka and locality totals match (131 visible + 17 suppressed = 148)
    const visibleTaluka = live.taluka_distribution.reduce((s, t) => s + (t.count ?? 0), 0);
    const visibleLocality = live.locality_distribution.reduce((s, l) => s + (l.count ?? 0), 0);
    expect(visibleTaluka).toBe(131);
    expect(visibleLocality).toBe(131);

    // SLA buckets reconcile cleanly to pending (61) and resolved (85)
    const sla = live.sla_performance;
    expect(
      (sla.confirmed_overdue_open_count ?? 0) +
      (sla.open_within_deadline_count ?? 0) +
      (sla.open_missing_due_at_count ?? 0)
    ).toBe(61);
    expect(
      (sla.confirmed_overdue_resolved_count ?? 0) +
      (sla.resolved_within_sla_count ?? 0) +
      (sla.resolved_missing_sla_baseline_count ?? 0)
    ).toBe(85);
    const riskBandSum = Object.values(sla.risk_band_counts_open_non_overdue ?? {}).reduce(
      (s, v) => s + v,
      0
    );
    expect(riskBandSum + (sla.open_without_prediction_count ?? 0)).toBe(
      sla.open_within_deadline_count
    );

    // Department export includes overdue, predicted risk, share_pct, and status_* columns
    const deptCols = bundle.tables.departments.columns;
    expect(deptCols).toEqual(
      expect.arrayContaining([
        'other_count',
        'share_pct',
        'confirmed_overdue_open_count',
        'confirmed_overdue_resolved_count',
        'predicted_at_risk_open_count',
        'human_review_count',
        'status_SUBMITTED',
        'status_LEGACY_HOLD',
      ])
    );

    // Static preview CSV metadata never claims data_source: LIVE or is_synthetic_data: false
    const previewConfig = {
      liveFormatBadgeLabel: 'Simulated Live-Format (Static Test Data)',
      syntheticFormatBadgeLabel: 'Synthetic Archive (Static Test Data)',
      totalKpiSubLabel: 'Static preview fixture (not recalculated by filters)',
      exportOriginLabel: 'PREVIEW_STATIC_LIVE_FORMAT' as const,
      exportFilenameTag: 'preview-static-live-format' as const,
      fixtureCoveragePeriod: '2026-07-01 to 2026-12-31 (NOT an applied date filter)',
      filterStaticNote: 'Individual filter selections are NOT recalculated in static preview mode.',
    };
    const previewCsv = serializeExportBundleToCsv(bundle, {
      previewConfig,
      selectedControls: { department_id: 'D002' },
    });
    expect(previewCsv).toContain('# data_source: PREVIEW_STATIC_LIVE_FORMAT');
    expect(previewCsv).toContain('# is_synthetic_data: true');
    expect(previewCsv).toContain('# preview_mode: true');
    expect(previewCsv).toContain('# fixture_coverage_period: 2026-07-01 to 2026-12-31');
    expect(previewCsv).toContain('# preview_selected_controls_not_applied: {"department_id":"D002"}');
    expect(previewCsv).not.toContain('# data_source: LIVE');
    expect(previewCsv).not.toContain('# is_synthetic_data: false');
    expect(buildExportFilename(bundle, 'all', previewConfig)).toBe(
      'mastermind-analytics-preview-static-live-format-all-all-start-to-all-end.csv'
    );
  });

  it('gives every filter form field a unique id/name and updates select title tooltip', async () => {
    const client: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue(PREVIEW_LIVE_SUMMARY),
      fetchExportBundle: vi.fn().mockResolvedValue(buildPreviewExportBundle(PREVIEW_LIVE_SUMMARY)),
    };
    const { container } = renderWithProviders(client, {
      previewConfig: {
        liveFormatBadgeLabel: 'Simulated Live-Format (Static Test Data)',
        syntheticFormatBadgeLabel: 'Synthetic Archive (Static Test Data)',
        totalKpiSubLabel: 'Static preview fixture (not recalculated by filters)',
        exportOriginLabel: 'PREVIEW_STATIC_LIVE_FORMAT',
        exportFilenameTag: 'preview-static-live-format',
        fixtureCoveragePeriod: '2026-07-01 to 2026-12-31 (NOT an applied date filter)',
        filterStaticNote: 'Not recalculated in preview.',
      },
    });
    await waitFor(() => expect(screen.getAllByText('148').length).toBeGreaterThanOrEqual(2));

    // Preview mode must NOT claim "Live Operational Data" or "Grievances matching selected filters"
    expect(screen.getByText('Simulated Live-Format (Static Test Data)')).toBeInTheDocument();
    expect(
      screen.getByText('Static preview fixture (not recalculated by filters)')
    ).toBeInTheDocument();
    expect(screen.queryByText('Live Operational Data', { selector: 'span' })).not.toBeInTheDocument();
    expect(screen.queryByText('Grievances matching selected filters')).not.toBeInTheDocument();

    // Every input/select/textarea has both id and name, with zero duplicate ids
    const fields = Array.from(container.querySelectorAll('input, select, textarea'));
    expect(fields.length).toBeGreaterThanOrEqual(7);
    const seenIds = new Set<string>();
    for (const el of fields) {
      const id = el.getAttribute('id');
      const name = el.getAttribute('name');
      expect(id).toBeTruthy();
      expect(name).toBeTruthy();
      expect(seenIds.has(id!)).toBe(false);
      seenIds.add(id!);
    }

    // Selecting D002 updates title tooltip with full department name
    const deptSelect = screen.getByLabelText('Department') as HTMLSelectElement;
    fireEvent.change(deptSelect, { target: { value: 'D002' } });
    expect(deptSelect.getAttribute('title')).toBe('D002 — Public Works & Roads');
  });

  it('keeps Synthetic Archive preview fixture and export bundle internally consistent across all sections', () => {
    const syn = PREVIEW_SYNTHETIC_SUMMARY;
    const bundle = buildPreviewExportBundle(syn);

    expect(bundle.data_source).toBe('SYNTHETIC_DEMO');
    expect(bundle.is_synthetic_data).toBe(true);

    // Status, department, category, and monthly sums must all match 80 total / 30 pending / 50 resolved
    const statusTotal = syn.status_summary.exact_statuses.reduce((s, x) => s + (x.count ?? 0), 0);
    expect(statusTotal).toBe(80);
    expect(syn.status_summary.exact_statuses.map((x) => x.status)).toEqual([
      'Submitted',
      'In Progress',
      'Resolved',
      'Closed',
    ]);

    const deptTotal = bundle.tables.departments.rows.reduce(
      (s, r) => s + (typeof r.total_count === 'number' ? r.total_count : 0),
      0
    );
    const deptPending = bundle.tables.departments.rows.reduce(
      (s, r) => s + (typeof r.pending_count === 'number' ? r.pending_count : 0),
      0
    );
    const deptResolved = bundle.tables.departments.rows.reduce(
      (s, r) => s + (typeof r.resolved_count === 'number' ? r.resolved_count : 0),
      0
    );
    expect(deptTotal).toBe(80);
    expect(deptPending).toBe(30);
    expect(deptResolved).toBe(50);

    const catTotal = bundle.tables.categories.rows.reduce(
      (s, r) => s + (typeof r.count === 'number' ? r.count : 0),
      0
    );
    expect(catTotal).toBe(80);

    const monthlySubs = bundle.tables.monthly_trends.rows.reduce(
      (s, r) => s + (typeof r.submissions === 'number' ? r.submissions : 0),
      0
    );
    const monthlyRes = bundle.tables.monthly_trends.rows.reduce(
      (s, r) => s + (typeof r.resolutions === 'number' ? r.resolutions : 0),
      0
    );
    expect(monthlySubs).toBe(80);
    expect(monthlyRes).toBe(50);

    // No live-only statuses or live-only counts leak into synthetic archive
    expect(syn.filter_options.statuses).toEqual(['Submitted', 'In Progress', 'Resolved', 'Closed']);
    expect(syn.department_stats.some((d) => d.department_id === 'UNASSIGNED')).toBe(false);
    expect(syn.category_distribution.some((c) => c.category_id === 'UNRESOLVED')).toBe(false);
    expect(syn.sla_performance.confirmed_overdue_open_count).toBeNull();
    expect(syn.sla_performance.predicted_at_risk_open_non_overdue_count).toBeNull();
    expect(syn.sla_performance.confirmed_overdue_resolved_count).toBe(32);
    expect(syn.sla_performance.resolved_within_sla_count).toBe(18);

    // CSV preserves suppression and null SLA values without coercing to 0
    const synCsv = serializeExportBundleToCsv(bundle);
    expect(synCsv).toContain('# data_source: SYNTHETIC_DEMO');
    expect(synCsv).toContain('PREVIEW_STATIC_EXPORT:');
    expect(synCsv).toContain('Resolved Past SLA');
    expect(synCsv).toContain('confirmed_overdue_open_count,confirmed_breach,,false');
    expect(synCsv).toContain('confirmed_overdue_resolved_count,confirmed_breach,32,false');
    expect(synCsv).toContain('predicted_at_risk_open_non_overdue_count,predicted_risk,,false');
    expect(synCsv).toContain('Degloor,Suppressed,,,,,,true,true,false');
    expect(synCsv).toContain('Kinwat,<5,,,,,,true,false,false');
    expect(synCsv).not.toContain('LEGACY_HOLD');
    expect(synCsv).not.toContain('HUMAN_REVIEW');
  });

  it('renders privacy-suppressed narrow cohort without converting nulls to zero', async () => {
    const client: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue(PREVIEW_SUPPRESSED_SUMMARY),
      fetchExportBundle: vi.fn().mockResolvedValue(buildPreviewExportBundle(PREVIEW_SUPPRESSED_SUMMARY)),
    };

    renderWithProviders(client);
    await waitFor(() => {
      expect(screen.getAllByText('<5').length).toBeGreaterThanOrEqual(2);
    });
    expect(
      screen.getAllByText(/Some aggregate counts are suppressed because the matching records fall below/).length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Suppressed').length).toBeGreaterThanOrEqual(2);
  });

  it('renders loading, empty, 401 unauthorized, 403 forbidden, and API unavailable states honestly', async () => {
    // Loading skeleton
    const loadingClient: AnalyticsServiceClient = {
      fetchSummary: () => new Promise(() => undefined),
      fetchExportBundle: vi.fn(),
    };
    const { unmount: u1 } = renderWithProviders(loadingClient);
    expect(screen.getByRole('status', { name: 'Loading grievance intelligence...' })).toBeInTheDocument();
    u1();

    // Empty state
    const emptyClient: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue(PREVIEW_EMPTY_SUMMARY),
      fetchExportBundle: vi.fn(),
    };
    const { unmount: u2 } = renderWithProviders(emptyClient);
    await waitFor(() => expect(screen.getByText('No matching grievances found')).toBeInTheDocument());
    u2();

    // 401 Unauthorized
    const onSignInClick = vi.fn();
    const unauthClient: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockRejectedValue(new ApiError(401, 'AUTHENTICATION_REQUIRED')),
      fetchExportBundle: vi.fn(),
    };
    const { unmount: u3 } = renderWithProviders(unauthClient, { onSignInClick });
    await waitFor(() => expect(screen.getByText('Authentication Required (401)')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(onSignInClick).toHaveBeenCalledTimes(1);
    u3();

    // 403 Forbidden
    const forbiddenClient: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockRejectedValue(new ApiError(403, 'ANALYTICS_ACCESS_DENIED')),
      fetchExportBundle: vi.fn(),
    };
    const { unmount: u4 } = renderWithProviders(forbiddenClient);
    await waitFor(() => expect(screen.getByText('Access Restricted (403)')).toBeInTheDocument());
    u4();

    // API Unavailable (must NOT fall back to fake numbers)
    const offlineClient: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
      fetchExportBundle: vi.fn(),
    };
    const { unmount: u5 } = renderWithProviders(offlineClient);
    await waitFor(() => expect(screen.getByText('Analytics API Unavailable')).toBeInTheDocument());
    expect(screen.getByText(/No synthetic or fallback figures are displayed/)).toBeInTheDocument();
    u5();
  });

  it('toggles mobile filters without resetting draft values and shows active chips when collapsed', async () => {
    const fetchSummary = vi.fn().mockResolvedValue(PREVIEW_LIVE_SUMMARY);
    const client: AnalyticsServiceClient = {
      fetchSummary,
      fetchExportBundle: vi.fn(),
    };

    renderWithProviders(client);
    await waitFor(() => expect(fetchSummary).toHaveBeenCalledTimes(1));

    const toggleBtn = screen.getByRole('button', { name: 'Show Filters' });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(toggleBtn).toHaveAttribute('aria-controls', 'mm-analytics-filter-form');

    // Expand filter form
    fireEvent.click(toggleBtn);
    expect(screen.getByRole('button', { name: 'Hide Filters' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    // Edit draft department without applying yet, then collapse and reopen
    const deptSelect = screen.getByLabelText('Department') as HTMLSelectElement;
    fireEvent.change(deptSelect, { target: { value: 'D001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hide Filters' }));
    expect(screen.getByRole('button', { name: 'Show Filters' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );

    // Draft value must remain preserved on re-expand
    fireEvent.click(screen.getByRole('button', { name: 'Show Filters' }));
    expect((screen.getByLabelText('Department') as HTMLSelectElement).value).toBe('D001');

    // Apply filter, then collapse — active chip must be visible
    fireEvent.click(screen.getByRole('button', { name: 'Apply Filters' }));
    await waitFor(() => expect(fetchSummary).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Hide Filters' }));
    expect(screen.getByText('Department: D001')).toBeInTheDocument();
  });

  it('supports tap/click and keyboard Enter selection on monthly trend bars', async () => {
    const client: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue(PREVIEW_LIVE_SUMMARY),
      fetchExportBundle: vi.fn(),
    };

    renderWithProviders(client);
    await waitFor(() => expect(screen.getAllByText('148').length).toBeGreaterThanOrEqual(2));

    const trendSection = screen.getByText('Monthly Submissions & Resolutions').closest('section')!;
    const octBar = within(trendSection).getByRole('button', { name: /2026-10:/ });
    const liveSummary = trendSection.querySelector('[aria-live="polite"]')!;
    expect(liveSummary).toHaveTextContent(/Tap, hover, or focus any month bar/);

    // Tap/click selects month
    fireEvent.click(octBar);
    expect(liveSummary).toHaveTextContent('2026-10');
    expect(liveSummary).toHaveTextContent('Submissions:');
    expect(liveSummary).toHaveTextContent('Resolutions:');

    // Tap/click again toggles off
    fireEvent.click(octBar);
    expect(liveSummary).toHaveTextContent(/Tap, hover, or focus any month bar/);

    // Keyboard Enter selects month
    fireEvent.keyDown(octBar, { key: 'Enter' });
    expect(liveSummary).toHaveTextContent('2026-10');
  });

  it('renders Hindi and Marathi translations via isolated analyticsCopy dictionary', async () => {
    const client: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue(PREVIEW_LIVE_SUMMARY),
      fetchExportBundle: vi.fn(),
    };

    window.localStorage.setItem('mastermind_lang', 'hi');
    const { unmount } = renderWithProviders(client);
    expect(screen.getByText('शिकायत विश्लेषण एवं निगरानी डैशबोर्ड')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText('पुष्ट समय-सीमा उल्लंघन')).toBeInTheDocument()
    );
    expect(screen.getAllByText('लंबित शिकायतें').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('निस्तारित शिकायतें').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('जल आपूर्ति एवं स्वच्छता').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('जल आपूर्ति').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('स्वच्छता').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('पाइपलाइन रिसाव एवं कम दबाव').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('नागरिक जानकारी की प्रतीक्षा').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/लाइव वर्गीकरण:/)).toBeInTheDocument();
    expect(screen.getByText(/सभी नागरिक पहचानकर्ता/)).toBeInTheDocument();
    expect(screen.getByText(/मासिक प्रवृत्तियाँ Asia\/Kolkata/)).toBeInTheDocument();
    expect(screen.getByText(/कृत्रिम प्रीव्यू डेटा:/)).toBeInTheDocument();
    expect(screen.getByText(/उच्च:/)).toBeInTheDocument();
    expect(screen.getByText(/गंभीर:/)).toBeInTheDocument();
    // Canonical option value remains untouched despite localized display label
    const hiDeptSelect = screen.getByLabelText('विभाग') as HTMLSelectElement;
    expect(Array.from(hiDeptSelect.options).some((o) => o.value === 'D001')).toBe(true);
    unmount();

    window.localStorage.setItem('mastermind_lang', 'mr');
    const { unmount: unmountMr } = renderWithProviders(client);
    expect(screen.getByText('तक्रार विश्लेषण व नियंत्रण डॅशबोर्ड')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText('मुदत उलटलेल्या तक्रारी')).toBeInTheDocument()
    );
    expect(screen.getAllByText('प्रलंबित तक्रारी').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('निकाली काढलेल्या तक्रारी').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('पाणीपुरवठा व स्वच्छता').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('पाणीपुरवठा').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('स्वच्छता').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('जलवाहिनी गळती व कमी दाब').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('नागरिकांकडून माहिती मिळण्याची प्रतीक्षा').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/थेट वर्गीकरण:/)).toBeInTheDocument();
    expect(screen.getByText(/सर्व नागरिक ओळखकर्ता/)).toBeInTheDocument();
    expect(screen.getByText(/मासिक प्रवृत्ती Asia\/Kolkata/)).toBeInTheDocument();
    expect(screen.getByText(/कृत्रिम प्रीव्यू डेटा:/)).toBeInTheDocument();
    expect(screen.getByText(/उच्च:/)).toBeInTheDocument();
    expect(screen.getByText(/गंभीर:/)).toBeInTheDocument();
    unmountMr();

    // Historical archive SLA title localized in Marathi + unknown warning preserved verbatim
    const customWarningClient: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockResolvedValue({
        ...PREVIEW_SYNTHETIC_SUMMARY,
        warnings: [...PREVIEW_SYNTHETIC_SUMMARY.warnings, 'RAW_BACKEND_NOTICE_XYZ'],
        sla_performance: {
          ...PREVIEW_SYNTHETIC_SUMMARY.sla_performance,
          model_versions: ['seeded-test-ml-v1', 'custom-vendor-v9'],
        },
      }),
      fetchExportBundle: vi.fn(),
    };
    const { unmount: unmountSynMr } = renderWithProviders(customWarningClient);
    await waitFor(() =>
      expect(screen.getAllByText('निर्धारित कालमर्यादेनंतर निकाली काढलेल्या तक्रारी').length).toBeGreaterThanOrEqual(1)
    );
    expect(screen.getByText('RAW_BACKEND_NOTICE_XYZ')).toBeInTheDocument();
    expect(screen.getByText(/कृत्रिम चाचणी डेटा \(SYNTHETIC_DEMO\):/)).toBeInTheDocument();
    expect(screen.getByText('कृत्रिम चाचणी अंदाज')).toBeInTheDocument();
    expect(screen.getByText('असत्यापित / अज्ञात मॉडेल')).toBeInTheDocument();
    unmountSynMr();

    // Verify Sign In CTA localization on 401 in Marathi
    const unauthClient: AnalyticsServiceClient = {
      fetchSummary: vi.fn().mockRejectedValue(new ApiError(401, 'AUTHENTICATION_REQUIRED')),
      fetchExportBundle: vi.fn(),
    };
    renderWithProviders(unauthClient, { onSignInClick: vi.fn() });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'साइन इन करा' })).toBeInTheDocument()
    );
  });
});
