import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { RecurringHotspotsPage } from '../pages/shared/RecurringHotspotsPage';
import type {
  HotspotDetailResponse,
  HotspotListResponse,
  HotspotRootCauseAnalysisOut,
  RecurringHotspotResult,
} from '../types/recurrence';

function seedSupervisorSession(options: { actorId: string; departmentId: string | null }) {
  window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'tok-sup-test');
  window.sessionStorage.setItem(
    'mastermind_role_meta_SUPERVISOR',
    JSON.stringify({
      role: 'SUPERVISOR',
      actorId: options.actorId,
      departmentId: options.departmentId,
    })
  );
}

function wrapPage(portal: 'admin' | 'department', devPreview = false) {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter
          initialEntries={[
            devPreview
              ? `/dev-preview/${portal}/recurring-hotspots`
              : `/${portal}/recurring-hotspots`,
          ]}
        >
          <RecurringHotspotsPage portal={portal} devPreview={devPreview} />
        </MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buildHotspotDetail(overrides: Partial<RecurringHotspotResult> = {}): RecurringHotspotResult {
  return {
    hotspot_id: 'HS-LIVE-001',
    normalized_taluka: 'nanded',
    normalized_locality: 'takli',
    display_taluka: 'Nanded',
    display_locality: 'Takli',
    coordinates: null,
    primary_category_id: 'C003',
    primary_category_label: 'Water Supply — Pipeline leakage',
    related_categories: ['C001'],
    departments_involved: ['D002'],
    total_grievance_count: 4,
    distinct_incident_count: 3,
    same_incident_duplicate_count: 1,
    previous_resolution_count: 2,
    post_resolution_recurrence_count: 2,
    reopened_grievance_count: 0,
    negative_feedback_count: 1,
    median_return_days: 28,
    first_incident_date: '2026-01-05T08:00:00Z',
    most_recent_incident_date: '2026-03-10T10:00:00Z',
    recurrence_status: 'RECURRING_AFTER_REPAIR',
    is_recurring_hotspot: true,
    recurrence_strength_indicator: 'HIGH',
    indicator_basis: 'Based on 3 distinct incidents and 2 post-resolution returns.',
    explanation: 'Three distinct incidents recorded with two returns after prior recorded resolutions.',
    data_origins: ['LIVE_DB'],
    supporting_grievance_refs: ['GRV-L-001', 'GRV-L-002', 'GRV-L-003', 'GRV-L-004'],
    supporting_incident_refs: ['INC-L-01', 'INC-L-02', 'INC-L-03'],
    chronological_incidents: [
      {
        episode_number: 1,
        episode_id: 'EP-L-01',
        persisted_incident_id: 'INC-L-01',
        link_source: 'persisted_incident',
        first_submitted_at: '2026-01-05T08:00:00Z',
        latest_submitted_at: '2026-01-05T14:00:00Z',
        latest_resolved_at: '2026-01-08T12:00:00Z',
        resolution_recorded: true,
        physical_repair_verified: false,
        has_reopened_grievance: false,
        reopened_count: 0,
        grievance_count: 2,
        duplicate_report_count: 1,
        has_date_only_records: false,
        is_post_resolution_recurrence: false,
        is_uncertain_boundary: false,
        prior_resolved_incident_ref: null,
        days_since_prior_resolution: null,
        negative_feedback_count: 0,
        uncertainty_flags: [],
        grievances: [
          {
            source_kind: 'live',
            grievance_id: 'uuid-l-001',
            public_reference: 'GRV-L-001',
            incident_id: 'INC-L-01',
            category_id: 'C003',
            category_label: 'Water Supply — Pipeline leakage',
            department_id: 'D002',
            taluka: 'Nanded',
            locality: 'Takli',
            coordinates: null,
            submitted_at: '2026-01-05T08:00:00Z',
            resolved_at: '2026-01-08T12:00:00Z',
            date_granularity: 'timestamp',
            status: 'RESOLVED',
            resolution_recorded: true,
            resolution_excerpt: 'Temporary joint seal applied.',
            citizen_feedback: null,
            summary_excerpt: 'Water main leakage near ward junction.',
            data_origin: 'LIVE_DB',
            reopened_count: 0,
            invalid_chronology: false,
            status_history: [],
          },
          {
            source_kind: 'live',
            grievance_id: 'uuid-l-002',
            public_reference: 'GRV-L-002',
            incident_id: 'INC-L-01',
            category_id: 'C003',
            category_label: 'Water Supply — Pipeline leakage',
            department_id: 'D002',
            taluka: 'Nanded',
            locality: 'Takli',
            coordinates: null,
            submitted_at: '2026-01-05T14:00:00Z',
            resolved_at: '2026-01-08T12:00:00Z',
            date_granularity: 'timestamp',
            status: 'RESOLVED',
            resolution_recorded: true,
            resolution_excerpt: null,
            citizen_feedback: null,
            summary_excerpt: 'Second citizen report for the same leak.',
            data_origin: 'LIVE_DB',
            reopened_count: 0,
            invalid_chronology: false,
            status_history: [],
          },
        ],
      },
      {
        episode_number: 2,
        episode_id: 'EP-L-02',
        persisted_incident_id: 'INC-L-02',
        link_source: 'single_record',
        first_submitted_at: '2026-02-05T09:00:00Z',
        latest_submitted_at: '2026-02-05T09:00:00Z',
        latest_resolved_at: '2026-02-08T11:00:00Z',
        resolution_recorded: true,
        physical_repair_verified: false,
        has_reopened_grievance: false,
        reopened_count: 0,
        grievance_count: 1,
        duplicate_report_count: 0,
        has_date_only_records: false,
        is_post_resolution_recurrence: true,
        is_uncertain_boundary: false,
        prior_resolved_incident_ref: 'INC-L-01',
        days_since_prior_resolution: 28,
        negative_feedback_count: 1,
        uncertainty_flags: [],
        grievances: [
          {
            source_kind: 'live',
            grievance_id: 'uuid-l-003',
            public_reference: 'GRV-L-003',
            incident_id: 'INC-L-02',
            category_id: 'C003',
            category_label: 'Water Supply — Pipeline leakage',
            department_id: 'D002',
            taluka: 'Nanded',
            locality: 'Takli',
            coordinates: null,
            submitted_at: '2026-02-05T09:00:00Z',
            resolved_at: '2026-02-08T11:00:00Z',
            date_granularity: 'timestamp',
            status: 'CLOSED',
            resolution_recorded: true,
            resolution_excerpt: null,
            citizen_feedback: 'Dissatisfied',
            summary_excerpt: 'Leakage reappeared after January closure.',
            data_origin: 'LIVE_DB',
            reopened_count: 0,
            invalid_chronology: false,
            status_history: [],
          },
        ],
      },
    ],
    cross_category_associations: [],
    evidence: {
      evidence_quality: 'MEDIUM',
      observed_facts: ['Three distinct incidents recorded in Takli.'],
      inferred_relationships: [],
      uncertainty_flags: ['physical_repair_not_verified'],
      uncertainty_explanations: ['Closed status does not independently verify physical pipe replacement.'],
      missing_evidence: ['No field inspection photograph attached.'],
      physical_repair_independently_verified: false,
      contains_synthetic_data: false,
      requires_authorized_human_review: true,
    },
    ...overrides,
  };
}

function buildListResponse(overrides: Partial<HotspotListResponse> = {}): HotspotListResponse {
  return {
    as_of: '2026-03-15T10:00:00Z',
    lookback_days: 1095,
    department_scope: null,
    total_records_evaluated: 12,
    live_records_evaluated: 12,
    historical_records_evaluated: 0,
    excluded_summary: {
      excluded_sensitive_or_masked: 1,
      excluded_missing_location: 0,
      excluded_missing_category: 0,
      excluded_outside_lookback_window: 0,
      excluded_draft_status: 0,
      excluded_invalid_chronology_timestamps: 0,
    },
    total_matching: 1,
    recurring_count: 1,
    single_incident_cluster_count: 0,
    limit: 200,
    offset: 0,
    has_more: false,
    items: [
      {
        hotspot_id: 'HS-LIVE-001',
        display_taluka: 'Nanded',
        display_locality: 'Takli',
        normalized_taluka: 'nanded',
        normalized_locality: 'takli',
        coordinates: null,
        primary_category_id: 'C003',
        primary_category_label: 'Water Supply — Pipeline leakage',
        related_categories: ['C001'],
        departments_involved: ['D002'],
        total_grievance_count: 4,
        distinct_incident_count: 3,
        same_incident_duplicate_count: 1,
        previous_resolution_count: 2,
        post_resolution_recurrence_count: 2,
        reopened_grievance_count: 0,
        negative_feedback_count: 1,
        median_return_days: 28,
        first_incident_date: '2026-01-05T08:00:00Z',
        most_recent_incident_date: '2026-03-10T10:00:00Z',
        recurrence_status: 'RECURRING_AFTER_REPAIR',
        is_recurring_hotspot: true,
        recurrence_strength_indicator: 'HIGH',
        evidence_quality: 'MEDIUM',
        explanation: 'Three distinct incidents recorded with two returns after prior recorded resolutions.',
        data_origins: ['LIVE_DB'],
        supporting_grievance_refs: ['GRV-L-001', 'GRV-L-002', 'GRV-L-003', 'GRV-L-004'],
        supporting_incident_refs: ['INC-L-01', 'INC-L-02', 'INC-L-03'],
        uncertainty_flags: ['physical_repair_not_verified'],
        has_cross_category_associations: true,
        requires_authorized_human_review: true,
      },
    ],
    parameters_used: {},
    advisory_notice: 'Advisory only — requires authorized officer review.',
    ...overrides,
  };
}

function buildAnalysisResponse(
  overrides: Partial<HotspotRootCauseAnalysisOut> = {}
): HotspotRootCauseAnalysisOut {
  const hotspot = buildHotspotDetail();
  return {
    hotspot_id: hotspot.hotspot_id,
    analysis_status: 'AI_GENERATED',
    analysis_source: 'GEMINI_STRUCTURED',
    ai_available: true,
    degraded_reason: null,
    cache_hit: false,
    model_name: 'gemini-2.5-flash',
    analyzed_at: '2026-03-15T10:05:00Z',
    observed_recurring_pattern: 'Repeated pipeline leakage reported in Takli across 3 distinct incidents.',
    possible_root_causes: [
      {
        hypothesis: 'Aging buried pipeline joint experiencing recurring pressure failure.',
        supporting_grievance_refs: ['GRV-L-001', 'GRV-L-003'],
        uncertainty_note: 'Requires excavation and pressure log inspection to confirm.',
        confirmed_fact: false,
        requires_authorized_officer_review: true,
      },
    ],
    recommended_preventive_inspection:
      'Schedule a joint pressure-line inspection of the Takli feeder main before closing again.',
    relevant_department_ids: ['D002'],
    uncertainty_explanation: 'Physical repair records are not independently verified.',
    verification_items: ['Inspect joint clamp integrity', 'Review supply pressure logs'],
    all_supporting_grievance_refs: ['GRV-L-001', 'GRV-L-003'],
    rejected_fabricated_refs: [],
    advisory_only: true,
    requires_authorized_officer_review: true,
    automated_actions_taken: false,
    hotspot,
    ...overrides,
  };
}

function createFetchMock(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/departments')) return jsonResponse([{ department_id: 'D002', department_name: 'Water Supply' }]);
    if (url.includes('/api/categories')) return jsonResponse([{ category_id: 'C003', category: 'Water Supply', subcategory: 'Pipeline leakage', sensitive: false, identity_hiding: false }]);
    return handler(url, init);
  });
}

describe('Extension 6 Phase 5 — Live Frontend-Backend Integration', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('1. Collector portal loads and renders live API hotspot data with Bearer auth', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    const fetchSpy = createFetchMock(() => jsonResponse(buildListResponse()));
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin');

    expect(await screen.findByText('Takli')).toBeInTheDocument();
    expect(screen.getByText(/12 evaluated/i)).toBeInTheDocument();
    expect(screen.queryByText(/DEMO-REC-001/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Awaiting Phase 5 Live API Integration/i)).not.toBeInTheDocument();

    const listCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('/api/recurrence/hotspots'));
    expect(listCall).toBeTruthy();
    const headers = new Headers(listCall?.[1]?.headers);
    expect(headers.get('Authorization')).toBe('Bearer tok-sup-test');
  });

  it('2. Department portal enforces scoped view, hides dept selector, and omits client department_id', async () => {
    seedSupervisorSession({ actorId: 'dept_sup_d002', departmentId: 'D002' });
    const fetchSpy = createFetchMock(() =>
      jsonResponse(buildListResponse({ department_scope: 'D002' }))
    );
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('department');

    expect(await screen.findByText('Takli')).toBeInTheDocument();
    expect(screen.getByText(/Department Scope: D002/i)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /filter by department/i })).not.toBeInTheDocument();

    const listCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('/api/recurrence/hotspots'));
    expect(String(listCall?.[0])).not.toContain('department_id=');
  });

  it('3. Inspect Evidence calls detail endpoint and renders historical episodes & duplicate distinction', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    const detailPayload: HotspotDetailResponse = {
      as_of: '2026-03-15T10:00:00Z',
      department_scope: null,
      hotspot: buildHotspotDetail(),
      advisory_only: true,
      requires_authorized_officer_review: true,
      automated_actions_taken: false,
    };
    const fetchSpy = createFetchMock((url) => {
      if (url.includes('/api/recurrence/hotspots/HS-LIVE-001')) return jsonResponse(detailPayload);
      return jsonResponse(buildListResponse());
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin');
    fireEvent.click(await screen.findByRole('button', { name: /inspect evidence/i }));

    expect(await screen.findByText(/GRV-L-001/)).toBeInTheDocument();
    expect(screen.getByText(/GRV-L-002/)).toBeInTheDocument();
    expect(screen.getByText(/GRV-L-003/)).toBeInTheDocument();
    expect(screen.getByText(/2 reports \(1 same-incident duplicate\(s\)\)/i)).toBeInTheDocument();
    expect(screen.getByText(/No field inspection photograph attached/i)).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/analyze'))).toBe(false);
  });

  it('4 & 5. Analyze button invokes POST /analyze explicitly and renders AI_GENERATED output', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    const fetchSpy = createFetchMock((url, init) => {
      if (url.includes('/analyze') && init?.method === 'POST') {
        return jsonResponse(buildAnalysisResponse());
      }
      if (url.includes('/api/recurrence/hotspots/HS-LIVE-001')) {
        return jsonResponse({
          as_of: '2026-03-15T10:00:00Z',
          department_scope: null,
          hotspot: buildHotspotDetail(),
          advisory_only: true,
          requires_authorized_officer_review: true,
          automated_actions_taken: false,
        });
      }
      return jsonResponse(buildListResponse());
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin');
    fireEvent.click(await screen.findByRole('button', { name: /inspect evidence/i }));
    const analyzeBtn = await screen.findByRole('button', { name: /analyze possible root causes/i });
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/analyze'))).toBe(false);

    fireEvent.click(analyzeBtn);

    expect(await screen.findByText(/Gemini Structured Output/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Aging buried pipeline joint experiencing recurring pressure failure/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Schedule a joint pressure-line inspection of the Takli feeder main/i)
    ).toBeInTheDocument();

    const postCall = fetchSpy.mock.calls.find(
      ([u, init]) => String(u).includes('/api/recurrence/hotspots/HS-LIVE-001/analyze') && init?.method === 'POST'
    );
    expect(postCall).toBeTruthy();
  });

  it('6. Renders DEGRADED_FALLBACK state honestly when Gemini is unavailable', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    const fetchSpy = createFetchMock((url, init) => {
      if (url.includes('/analyze') && init?.method === 'POST') {
        return jsonResponse(
          buildAnalysisResponse({
            analysis_status: 'DEGRADED_FALLBACK',
            analysis_source: 'DETERMINISTIC_FALLBACK',
            ai_available: false,
            degraded_reason: 'gemini_quota_exceeded',
            possible_root_causes: [],
          })
        );
      }
      if (url.includes('/api/recurrence/hotspots/HS-LIVE-001')) {
        return jsonResponse({
          as_of: '2026-03-15T10:00:00Z',
          department_scope: null,
          hotspot: buildHotspotDetail(),
          advisory_only: true,
          requires_authorized_officer_review: true,
          automated_actions_taken: false,
        });
      }
      return jsonResponse(buildListResponse());
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin');
    fireEvent.click(await screen.findByRole('button', { name: /inspect evidence/i }));
    fireEvent.click(await screen.findByRole('button', { name: /analyze possible root causes/i }));

    expect(
      await screen.findByText(/AI analysis unavailable — showing evidence-grounded fallback/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Reason: gemini_quota_exceeded/i)).toBeInTheDocument();
  });

  it('7. Renders genuine empty state on empty API response', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    vi.stubGlobal(
      'fetch',
      createFetchMock(() =>
        jsonResponse(
          buildListResponse({
            items: [],
            recurring_count: 0,
            total_matching: 0,
          })
        )
      )
    );

    wrapPage('admin');
    expect(await screen.findByText(/No hotspot records available/i)).toBeInTheDocument();
    expect(screen.queryByText(/DEMO-REC-001/i)).not.toBeInTheDocument();
  });

  it('8. Clears previously loaded records immediately when API returns 403', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    let callCount = 0;
    const fetchSpy = createFetchMock((url) => {
      if (url.includes('/api/recurrence/hotspots')) {
        callCount += 1;
        if (callCount === 1) return jsonResponse(buildListResponse());
        return jsonResponse({ detail: 'Forbidden for current scope' }, 403);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin');
    expect(await screen.findByText('Takli')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }));
    expect(await screen.findByText(/Forbidden for current scope/i)).toBeInTheDocument();
    expect(screen.queryByText('Takli')).not.toBeInTheDocument();
  });

  it('9. Network failure shows error state without falling back to synthetic fixtures', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    vi.stubGlobal(
      'fetch',
      createFetchMock(() => Promise.reject(new TypeError('Failed to fetch')))
    );

    wrapPage('admin');
    expect(await screen.findByText(/Failed to fetch/i)).toBeInTheDocument();
    expect(screen.queryByText(/DEMO-REC-001/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Canal Road \(Synthetic Demo\)/i)).not.toBeInTheDocument();
  });

  it('10. Clicking Refresh fetches updated server data cleanly', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    let listHits = 0;
    const fetchSpy = createFetchMock((url) => {
      if (url.includes('/api/recurrence/hotspots')) {
        listHits += 1;
        if (listHits === 1) return jsonResponse(buildListResponse());
        const updated = buildListResponse({
          total_records_evaluated: 15,
          items: [
            {
              ...buildListResponse().items[0],
              hotspot_id: 'HS-LIVE-002',
              display_locality: 'Degloor Naka',
            },
          ],
        });
        return jsonResponse(updated);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin');
    expect(await screen.findByText('Takli')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }));
    expect(await screen.findByText('Degloor Naka')).toBeInTheDocument();
    expect(screen.getByText(/15 evaluated/i)).toBeInTheDocument();
  });

  it('11. Safely renders optional/missing evidence fields and marks paginated KPI scope honestly', async () => {
    seedSupervisorSession({ actorId: 'collector_1', departmentId: null });
    const sparse = buildHotspotDetail({
      coordinates: null,
      median_return_days: null,
      related_categories: [],
      chronological_incidents: [
        {
          ...buildHotspotDetail().chronological_incidents[0],
          latest_resolved_at: null,
          resolution_recorded: false,
          grievances: [
            {
              ...buildHotspotDetail().chronological_incidents[0].grievances[0],
              resolved_at: null,
              resolution_recorded: false,
              resolution_excerpt: null,
              citizen_feedback: null,
              status_history: [],
            },
          ],
        },
      ],
    });
    const fetchSpy = createFetchMock((url) => {
      if (url.includes('/api/recurrence/hotspots/HS-LIVE-001')) {
        return jsonResponse({
          as_of: '2026-03-15T10:00:00Z',
          department_scope: null,
          hotspot: sparse,
          advisory_only: true,
          requires_authorized_officer_review: true,
          automated_actions_taken: false,
        });
      }
      return jsonResponse(
        buildListResponse({
          has_more: true,
          total_matching: 5,
          items: [
            {
              ...buildListResponse().items[0],
              coordinates: null,
              median_return_days: null,
              related_categories: [],
              has_cross_category_associations: false,
            },
          ],
        })
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin');
    expect(await screen.findByText('Takli')).toBeInTheDocument();
    expect(screen.getAllByText(/current page only/i).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /inspect evidence/i }));
    await waitFor(() => {
      expect(screen.getByText(/No recorded resolution timestamp/i)).toBeInTheDocument();
    });
  });

  it('12. Dev preview route remains completely isolated from live recurrence backend calls', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('fetch must not be called in dev preview mode');
    });
    vi.stubGlobal('fetch', fetchSpy);

    wrapPage('admin', true);
    expect(await screen.findByText('Canal Road (Synthetic Demo)')).toBeInTheDocument();
    expect(screen.getAllByText(/Dev Preview · Synthetic Fixtures/i).length).toBeGreaterThanOrEqual(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
