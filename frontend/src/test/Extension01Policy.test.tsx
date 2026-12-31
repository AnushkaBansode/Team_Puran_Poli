import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';

const originalFetch = globalThis.fetch;

const ACTIVE_SCHEMA_V1 = {
  version_number: 1,
  version_label: 'V1',
  description: 'Baseline V1 policy snapshot',
  activated_at: '2026-12-28T00:00:00Z',
  departments: [
    {
      department_id: 'D002',
      department_name: 'Public Works & Roads',
      service_scope: 'District roads',
      jurisdiction_type: 'District',
      jurisdiction_mapping: 'All',
      contact_channel: 'SIMULATED_PORTAL_SINK',
      mock_webhook_id: 'wh-2',
    },
    {
      department_id: 'D021',
      department_name: 'Road Inspection & Rapid Repair',
      service_scope: 'Rapid road inspection',
      jurisdiction_type: 'District',
      jurisdiction_mapping: 'All',
      contact_channel: 'SIMULATED_PORTAL_SINK',
      mock_webhook_id: 'wh-21',
    },
  ],
  categories: [
    {
      category_id: 'C001',
      category: 'Roads and Infrastructure',
      subcategory: 'Potholes',
      responsible_department_id: 'D002',
      responsible_department: 'Public Works & Roads',
      default_assignee: 'Public Works - Duty Officer',
      sla_days: 5,
      sensitive: false,
      identity_hiding: false,
      default_priority: 'MEDIUM',
      auto_resolution_allowed: true,
      policy_note: 'Standard V1 road rule',
      required_fields: ['impact'],
      evidence_mode: 'standard',
      escalation_hours: '24|12',
    },
  ],
  fields: [
    {
      field_id: 'impact',
      prompt: 'Severity Level',
      field_type: 'enum',
      constraint_spec: 'single_household|street',
      display_order: 1,
      active_version_number: 1,
    },
    {
      field_id: 'landmark',
      prompt: 'Nearest Landmark',
      field_type: 'text',
      constraint_spec: null,
      display_order: 2,
      active_version_number: 1,
    },
  ],
  local_rules: [],
};

const ACTIVE_SCHEMA_V2 = {
  ...ACTIVE_SCHEMA_V1,
  version_number: 2,
  version_label: 'V2',
  description: 'Updated V2 policy',
  categories: [
    {
      ...ACTIVE_SCHEMA_V1.categories[0],
      responsible_department_id: 'D021',
      responsible_department: 'Road Inspection & Rapid Repair',
      sla_days: 4,
      required_fields: ['landmark', 'impact'],
      evidence_mode: 'before_after',
      escalation_hours: '12|6',
    },
  ],
};

function setDistrictAdminSession() {
  window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'jwt-admin');
  window.sessionStorage.setItem(
    'mastermind_role_meta_SUPERVISOR',
    JSON.stringify({ role: 'SUPERVISOR', actorId: 'collector_nanded', departmentId: null })
  );
}

function setCitizenSession() {
  window.sessionStorage.setItem(
    'mastermind_citizen_auth',
    JSON.stringify({
      actorId: 'cit-1',
      sessionId: 'cit-ext1-sess',
      accessToken: 'jwt-cit',
    })
  );
}

describe('Extension 01 Live Policy & Schema UI', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('allows District Admin to activate V2 and inspect Live Citizen Form Preview', async () => {
    setDistrictAdminSession();
    let activeSchema = ACTIVE_SCHEMA_V1;
    const versions = [
      {
        version_id: 'v1',
        version_number: 1,
        version_label: 'V1',
        description: 'Baseline',
        source_type: 'BASELINE',
        status: 'ACTIVE',
        is_active: true,
        snapshot_hash: 'abc123def456',
        re_evaluated_count: 0,
        activated_by: 'system',
        activated_at: '2026-12-28T00:00:00Z',
        created_at: '2026-12-28T00:00:00Z',
        categories_count: 1,
        departments_count: 2,
        fields_count: 2,
        local_rules_count: 0,
      },
    ];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/policies/active-schema')) {
        return new Response(JSON.stringify(activeSchema), { status: 200 });
      }
      if (url.endsWith('/api/policies/versions')) {
        return new Response(JSON.stringify(versions), { status: 200 });
      }
      if (url.endsWith('/api/policies/datasets')) {
        return new Response(
          JSON.stringify({
            dataset_root_available: true,
            valid_versions: [
              {
                version_name: 'V2',
                departments_count: 20,
                categories_count: 50,
                fields_count: 5,
                local_rules_count: 8,
                has_policy_cases: true,
              },
            ],
            invalid_v3_scenarios: ['unsafe_closure.csv'],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/policies/activate-dataset') && init?.method === 'POST') {
        activeSchema = ACTIVE_SCHEMA_V2;
        versions[0].is_active = false;
        versions[0].status = 'SUPERSEDED';
        versions.unshift({
          version_id: 'v2',
          version_number: 2,
          version_label: 'V2',
          description: 'Official V2',
          source_type: 'DATASET',
          status: 'ACTIVE',
          is_active: true,
          snapshot_hash: 'v2hash999',
          re_evaluated_count: 3,
          activated_by: 'collector_nanded',
          activated_at: '2026-12-30T10:00:00Z',
          created_at: '2026-12-30T10:00:00Z',
          categories_count: 1,
          departments_count: 2,
          fields_count: 2,
          local_rules_count: 0,
        });
        return new Response(
          JSON.stringify({
            activated: true,
            idempotent_replay: false,
            version: versions[0],
            re_evaluated_count: 3,
            updated_grievance_refs: ['GRV-2026-OPEN1'],
            message: 'Policy V2 activated cleanly.',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not mocked' }), { status: 404 });
    }) as typeof fetch;

    render(
      <MemoryRouter initialEntries={['/admin/policies']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Active Policy: V1/i)).toBeInTheDocument();
    const activateBtn = await screen.findByRole('button', { name: /Activate V2/i });
    fireEvent.click(activateBtn);

    await waitFor(() => {
      expect(screen.getByText(/Policy V2 activated cleanly/i)).toBeInTheDocument();
    });

    // Switch to Live Citizen Form Preview and verify V2 fields & D021 4-day SLA appear
    fireEvent.click(screen.getByRole('tab', { name: /Live Citizen Form Preview/i }));
    expect(await screen.findByText(/Nearest Landmark/i)).toBeInTheDocument();
    expect(screen.getByText(/4 day\(s\)/i)).toBeInTheDocument();
  });

  it('displays newly required missing policy fields on CitizenTrackingPage and submits supplement', async () => {
    setCitizenSession();
    let caseRecord = {
      grievance_id: 'g-track-1',
      public_reference: 'GRV-2026-POL1',
      language: 'en',
      original_text: 'Pothole on Station Road',
      normalised_text: 'Pothole on Station Road',
      category_id: 'C001',
      category_label: 'Roads — Potholes',
      subcategory_label: 'Potholes',
      department_id: 'D021',
      department_name: 'Road Inspection & Rapid Repair',
      assignee_id: 'Duty Officer',
      broad_location_taluka: 'Nanded',
      broad_location_locality: 'Station Road',
      urgency: 'high',
      status: 'ASSIGNED',
      confidence: 0.94,
      sensitive: false,
      identity_hiding: false,
      policy_decision: 'AUTO_ELIGIBLE',
      policy_reason_codes: ['POLICY_CHECKS_PASSED'],
      policy_version_number: 2,
      policy_history: [{ policy_version_number: 1, department_id: 'D002', replaced_by_version: 'V2' }],
      answers: {},
      missing_required_fields: [
        {
          field_id: 'landmark',
          prompt: 'Nearest Landmark',
          field_type: 'text',
          constraint_spec: null,
          reason: 'missing',
        },
      ],
      evidence_mode: 'before_after',
      escalation_hours: '12|6',
      created_at: '2026-12-28T00:00:00Z',
      due_at: '2027-01-01T00:00:00Z',
      status_history: [],
      notifications: [],
      precedents: [],
      duplicate_candidates: [],
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/grievances/GRV-2026-POL1/supplement') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body.answers.landmark).toBe('Near Clock Tower');
        caseRecord = {
          ...caseRecord,
          answers: { landmark: 'Near Clock Tower' },
          missing_required_fields: [],
        };
        return new Response(JSON.stringify(caseRecord), { status: 200 });
      }
      if (url.endsWith('/api/grievances/GRV-2026-POL1')) {
        return new Response(JSON.stringify(caseRecord), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    render(
      <MemoryRouter initialEntries={['/citizen/track-grievance/GRV-2026-POL1']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/Updated Policy V2 Requires Additional Details/i)
    ).toBeInTheDocument();

    const landmarkInput = screen.getByLabelText(/Nearest Landmark/i);
    fireEvent.change(landmarkInput, { target: { value: 'Near Clock Tower' } });
    fireEvent.click(screen.getByRole('button', { name: /Submit Missing Details/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Additional information saved to your existing grievance/i)
      ).toBeInTheDocument();
    });
  });

  it('renders active dynamic schema fields in CitizenIntakePage Stage 2 and validates them before submit', async () => {
    setCitizenSession();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/categories')) {
        return new Response(JSON.stringify(ACTIVE_SCHEMA_V2.categories), { status: 200 });
      }
      if (url.endsWith('/api/policies/active-schema')) {
        return new Response(JSON.stringify(ACTIVE_SCHEMA_V2), { status: 200 });
      }
      if (url.endsWith('/api/intake/text') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            request_id: 'req-dyn-1',
            status: 'WAITING_CONFIRMATION',
            language: 'en',
            is_code_mixed: false,
            detected_languages: ['en'],
            original_text: 'Road pothole at Station Road',
            normalised_text: 'Road pothole at Station Road',
            transcript: null,
            draft: {
              category_id: 'C001',
              category_label: 'Roads and Infrastructure — Potholes',
              description: 'Road pothole at Station Road',
              broad_location_taluka: 'Nanded',
              broad_location_locality: 'Station Road',
              urgency: 'high',
              contact_preference: 'portal',
              missing_fields: [],
              follow_up_questions: [],
            },
            confidence: 0.94,
            requires_confirmation: true,
            clarification_required: false,
            clarification_complete: true,
            clarification_turn_count: 0,
            clarification_questions: [],
            workflow_trace: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/intake/req-dyn-1/confirm') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body.draft.answers).toEqual({
          landmark: 'Near Bus Stand',
          impact: 'street',
        });
        return new Response(
          JSON.stringify({
            grievance_id: 'g-dyn-1',
            public_reference: 'GRV-2026-DYN1',
            request_id: 'req-dyn-1',
            language: 'en',
            original_text: 'Road pothole at Station Road',
            normalised_text: 'Road pothole at Station Road',
            description: 'Road pothole at Station Road',
            category_id: 'C001',
            category_label: 'Roads — Potholes',
            subcategory_label: 'Potholes',
            department_id: 'D021',
            department_name: 'Road Inspection & Rapid Repair',
            assignee_id: 'Duty Officer',
            broad_location_taluka: 'Nanded',
            broad_location_locality: 'Station Road',
            urgency: 'high',
            status: 'ASSIGNED',
            created_at: '2026-12-30T10:00:00Z',
            due_at: '2027-01-03T10:00:00Z',
            sensitive: false,
            identity_hiding: false,
            complainant_display: 'cit-ext1-sess',
            root_incident_id: null,
            ai_summary: 'Road pothole',
            confidence: 0.94,
            policy: { decision: 'AUTO_ELIGIBLE', reason_codes: ['POLICY_CHECKS_PASSED'], sensitive: false, identity_hiding: false, auto_close_blocked: false, human_review_required: false, explanation: 'OK' },
            explainability: { category_reason: 'OK', department_reason: 'OK', sensitivity_reason: 'OK', duplicate_reason: 'OK', priority_sla_reason: 'OK', confidence: 0.94, supporting_evidence: [] },
            precedents: [],
            duplicate_candidates: [],
            sla_prediction: { predicted_risk: 0.2, risk_band: 'LOW', predicted_resolution_hours: 48, due_at: '2027-01-03T10:00:00Z', remaining_hours: 96, model_version: 'v1', drivers: [], escalation_triggered: false, recommended_action: 'OK' },
            workflow_trace: [],
            status_history: [],
            notifications: [],
            audit_events: [],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    render(
      <MemoryRouter initialEntries={['/citizen/register-grievance']}>
        <AppRoutes />
      </MemoryRouter>
    );

    const textarea = await screen.findByLabelText(/Describe your grievance/i);
    fireEvent.change(textarea, { target: { value: 'Road pothole at Station Road' } });
    fireEvent.click(screen.getByRole('button', { name: /Analyze/i }));

    expect(await screen.findByText(/Category Policy Requirements/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Nearest Landmark \*/i), {
      target: { value: 'Near Bus Stand' },
    });
    fireEvent.change(screen.getByLabelText(/Severity Level/i), {
      target: { value: 'street' },
    });

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]);
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Submit Grievance/i }));

    expect(await screen.findByText('GRV-2026-DYN1')).toBeInTheDocument();
  });

  it('triggers exactly one activation API call for only the clicked dataset button (V2, V3, or V4)', async () => {
    setDistrictAdminSession();
    const activationPayloads: Array<{ version_name: string; invalid_scenario: string | null }> = [];
    let resolveInFlight: ((res: Response) => void) | null = null;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/policies/active-schema')) {
        return new Response(JSON.stringify(ACTIVE_SCHEMA_V1), { status: 200 });
      }
      if (url.endsWith('/api/policies/versions')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/policies/datasets')) {
        return new Response(
          JSON.stringify({
            dataset_root_available: true,
            valid_versions: [
              {
                version_name: 'V2',
                departments_count: 20,
                categories_count: 50,
                fields_count: 5,
                local_rules_count: 8,
                has_policy_cases: true,
              },
              {
                version_name: 'V3',
                departments_count: 22,
                categories_count: 55,
                fields_count: 6,
                local_rules_count: 10,
                has_policy_cases: true,
              },
              {
                version_name: 'V4',
                departments_count: 24,
                categories_count: 60,
                fields_count: 7,
                local_rules_count: 12,
                has_policy_cases: true,
              },
            ],
            invalid_v3_scenarios: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/policies/activate-dataset') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body)) as {
          version_name: string;
          invalid_scenario: string | null;
        };
        activationPayloads.push(parsed);
        return new Promise<Response>((resolve) => {
          resolveInFlight = resolve;
        });
      }
      return new Response(JSON.stringify({ detail: 'Not mocked' }), { status: 404 });
    }) as typeof fetch;

    render(
      <MemoryRouter initialEntries={['/admin/policies']}>
        <AppRoutes />
      </MemoryRouter>
    );

    const btnV2 = await screen.findByRole('button', { name: 'Activate V2' });
    const btnV3 = screen.getByRole('button', { name: 'Activate V3' });
    const btnV4 = screen.getByRole('button', { name: 'Activate V4' });

    // Click V3 -> only V3 activates & only V3 button shows Activating V3…
    fireEvent.click(btnV3);
    await waitFor(() => {
      expect(activationPayloads).toEqual([{ version_name: 'V3', invalid_scenario: null }]);
    });
    expect(await screen.findByRole('button', { name: 'Activating V3…' })).toHaveAttribute(
      'aria-busy',
      'true'
    );
    expect(btnV2).toHaveAttribute('aria-busy', 'false');
    expect(btnV4).toHaveAttribute('aria-busy', 'false');

    // Complete V3 activation cleanly
    resolveInFlight!(
      new Response(
        JSON.stringify({
          activated: true,
          idempotent_replay: false,
          version: {
            version_id: 'v3',
            version_number: 3,
            version_label: 'V3',
            description: 'Official V3',
            source_type: 'DATASET',
            status: 'ACTIVE',
            is_active: true,
            snapshot_hash: 'v3hash',
            re_evaluated_count: 1,
            activated_by: 'collector_nanded',
            activated_at: '2026-12-30T10:00:00Z',
            created_at: '2026-12-30T10:00:00Z',
            categories_count: 55,
            departments_count: 22,
            fields_count: 6,
            local_rules_count: 10,
          },
          re_evaluated_count: 1,
          updated_grievance_refs: [],
          message: 'Policy V3 activated.',
        }),
        { status: 200 }
      )
    );

    const btnV2After = await screen.findByRole('button', { name: 'Activate V2' });
    fireEvent.click(btnV2After);
    await waitFor(() => {
      expect(activationPayloads).toEqual([
        { version_name: 'V3', invalid_scenario: null },
        { version_name: 'V2', invalid_scenario: null },
      ]);
    });

    resolveInFlight!(
      new Response(
        JSON.stringify({
          activated: true,
          idempotent_replay: false,
          version: {
            version_id: 'v2',
            version_number: 2,
            version_label: 'V2',
            description: 'Official V2',
            source_type: 'DATASET',
            status: 'ACTIVE',
            is_active: true,
            snapshot_hash: 'v2hash',
            re_evaluated_count: 0,
            activated_by: 'collector_nanded',
            activated_at: '2026-12-30T10:00:00Z',
            created_at: '2026-12-30T10:00:00Z',
            categories_count: 50,
            departments_count: 20,
            fields_count: 5,
            local_rules_count: 8,
          },
          re_evaluated_count: 0,
          updated_grievance_refs: [],
          message: 'Policy V2 activated.',
        }),
        { status: 200 }
      )
    );

    const btnV4After = await screen.findByRole('button', { name: 'Activate V4' });
    fireEvent.click(btnV4After);
    await waitFor(() => {
      expect(activationPayloads).toEqual([
        { version_name: 'V3', invalid_scenario: null },
        { version_name: 'V2', invalid_scenario: null },
        { version_name: 'V4', invalid_scenario: null },
      ]);
    });

    resolveInFlight!(
      new Response(
        JSON.stringify({
          activated: true,
          idempotent_replay: false,
          version: {
            version_id: 'v4',
            version_number: 4,
            version_label: 'V4',
            description: 'Official V4',
            source_type: 'DATASET',
            status: 'ACTIVE',
            is_active: true,
            snapshot_hash: 'v4hash',
            re_evaluated_count: 0,
            activated_by: 'collector_nanded',
            activated_at: '2026-12-30T10:00:00Z',
            created_at: '2026-12-30T10:00:00Z',
            categories_count: 60,
            departments_count: 24,
            fields_count: 7,
            local_rules_count: 12,
          },
          re_evaluated_count: 0,
          updated_grievance_refs: [],
          message: 'Policy V4 activated.',
        }),
        { status: 200 }
      )
    );

    await screen.findByText(/Policy V4 activated/i);
    expect(activationPayloads).toHaveLength(3);
  });
});
