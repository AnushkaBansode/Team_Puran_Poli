import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { PromiseListPanel } from '../components/promises/PromiseListPanel';
import { PromiseMonitoringPanel } from '../components/promises/PromiseMonitoringPanel';
import {
  formatIstDateTime,
  formatSweepSummary,
  getPromiseCopy,
  istDatetimeLocalToUtcIso,
  toIstDatetimeLocalValue,
} from '../components/promises/promiseCopy';
import { promiseService } from '../services/promiseService';
import type {
  CivicPromise,
  ExtractPromisesResponse,
  GrievancePromisesListResponse,
  PromiseMonitoringResponse,
} from '../types/promise';

vi.mock('../services/promiseService', () => ({
  promiseService: {
    extractPromises: vi.fn(),
    confirmPromises: vi.fn(),
    listGrievancePromises: vi.fn(),
    reviseDeadline: vi.fn(),
    fulfillPromise: vi.fn(),
    cancelPromise: vi.fn(),
    getDepartmentMonitoring: vi.fn(),
    getDistrictMonitoring: vi.fn(),
    triggerSweep: vi.fn(),
  },
}));

const mockedService = vi.mocked(promiseService);

function makePromise(overrides: Partial<CivicPromise> = {}): CivicPromise {
  return {
    promise_id: 'prm-1',
    grievance_id: 'grv-1',
    public_reference: 'GRV-2026-WTR001',
    department_id: 'D01',
    department_name: 'Water Supply Department',
    action_text: 'Arrange a water tanker',
    source_quote: 'arrange a water tanker tomorrow',
    deadline_phrase: 'tomorrow',
    responsible_authority: 'Water Supply Department',
    status: 'PENDING',
    display_status: 'OVERDUE',
    original_due_at: '2026-12-29T18:29:59Z',
    due_at: '2026-12-29T18:29:59Z',
    revision_count: 0,
    source_method: 'DETERMINISTIC_FALLBACK',
    confirmed_by: 'water_off_1',
    confirmed_at: '2026-12-28T10:00:00Z',
    policy_version_number: 1,
    version: 1,
    created_at: '2026-12-28T10:00:00Z',
    updated_at: '2026-12-28T10:00:00Z',
    indicators: {
      overdue_within_grievance_sla: true,
      original_deadline_missed: true,
      original_missed_despite_revision: false,
      repeated_revisions: false,
      repeated_revision_threshold: 2,
      hours_remaining: -4.5,
      grievance_due_at: '2027-01-04T10:00:00Z',
      grievance_original_due_at: '2027-01-04T10:00:00Z',
      grievance_status: 'IN_PROGRESS',
      grievance_within_sla: true,
      explanation: ['Overdue while grievance SLA remains healthy.'],
    },
    events: [
      {
        event_id: 'ev-1',
        promise_id: 'prm-1',
        grievance_id: 'grv-1',
        event_type: 'CONFIRMED',
        new_status: 'PENDING',
        new_due_at: '2026-12-29T18:29:59Z',
        reason: 'Officer confirmed commitment.',
        evidence_verified: false,
        actor_type: 'OFFICER',
        actor_id: 'water_off_1',
        created_at: '2026-12-28T10:00:00Z',
      },
    ],
    ...overrides,
  };
}

function makeListResponse(promises: CivicPromise[]): GrievancePromisesListResponse {
  return {
    grievance_id: 'grv-1',
    public_reference: 'GRV-2026-WTR001',
    grievance_status: 'IN_PROGRESS',
    grievance_due_at: '2027-01-04T10:00:00Z',
    grievance_original_due_at: '2027-01-04T10:00:00Z',
    grievance_within_sla: true,
    total_confirmed: promises.length,
    promises,
  };
}

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <LanguageProvider>{ui}</LanguageProvider>
    </MemoryRouter>
  );
}

describe('Civic Promise Tracker UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.setItem('mastermind_lang', 'en');
  });

  it('extracts multiple commitments and requires explicit officer confirmation', async () => {
    mockedService.listGrievancePromises.mockResolvedValueOnce(makeListResponse([]));
    const extractResp: ExtractPromisesResponse = {
      grievance_id: 'grv-1',
      public_reference: 'GRV-2026-WTR001',
      extraction_source: 'DETERMINISTIC_FALLBACK',
      ai_available: false,
      fallback_reason: 'gemini_not_configured',
      privacy_mode_local_only: false,
      reference_timestamp: '2026-12-30T10:00:00Z',
      timezone_used: 'Asia/Kolkata',
      rejected_count: 0,
      rejected_items: [],
      security_warnings: [],
      advisory_notice: 'Advisory only.',
      candidates: [
        {
          temp_id: 'c1',
          kind: 'ACTIONABLE',
          action_text: 'Arrange a water tanker',
          source_quote: 'arrange a water tanker tomorrow',
          deadline_phrase: 'tomorrow',
          proposed_due_at: '2026-12-31T18:29:59Z',
          responsible_authority: 'Water Supply Department',
          needs_clarification: false,
          validation_flags: [],
        },
        {
          temp_id: 'c2',
          kind: 'ACTIONABLE',
          action_text: 'Inspect the damaged pipeline',
          source_quote: 'inspect the damaged pipeline within two days',
          deadline_phrase: 'within two days',
          proposed_due_at: '2027-01-01T10:00:00Z',
          responsible_authority: 'Water Supply Department',
          needs_clarification: false,
          validation_flags: [],
        },
      ],
    };
    mockedService.extractPromises.mockResolvedValueOnce(extractResp);
    mockedService.confirmPromises.mockResolvedValueOnce(makeListResponse([makePromise()]));
    mockedService.listGrievancePromises.mockResolvedValueOnce(makeListResponse([makePromise()]));

    renderWithProviders(
      <PromiseListPanel
        grievanceId="grv-1"
        grievanceRef="GRV-2026-WTR001"
        mode="officer"
        authRole="OFFICER"
      />
    );

    await waitFor(() => expect(screen.getByText('Extract Commitments')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Extract Commitments'));
    fireEvent.click(screen.getByText('Load water supply demo'));
    fireEvent.click(screen.getByText('Analyze Response'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Arrange a water tanker')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Inspect the damaged pipeline')).toBeInTheDocument();
    });
    expect(mockedService.confirmPromises).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Confirm Selected Commitments'));
    await waitFor(() => expect(mockedService.confirmPromises).toHaveBeenCalledTimes(1));
    expect(mockedService.confirmPromises.mock.calls[0][1].officer_confirmed).toBe(true);
    expect(mockedService.confirmPromises.mock.calls[0][2]).toBeTruthy();
  });

  it('flags vague commitments for clarification and handles extraction API error', async () => {
    mockedService.listGrievancePromises.mockResolvedValueOnce(makeListResponse([]));
    mockedService.extractPromises.mockRejectedValueOnce(new Error('Gemini gateway unavailable'));

    renderWithProviders(
      <PromiseListPanel
        grievanceId="grv-1"
        grievanceRef="GRV-2026-WTR001"
        mode="officer"
        authRole="OFFICER"
      />
    );
    await waitFor(() => expect(screen.getByText('Extract Commitments')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Extract Commitments'));
    fireEvent.change(screen.getByLabelText('Officer Response Text'), {
      target: { value: 'We will look into it soon.' },
    });
    fireEvent.click(screen.getByText('Analyze Response'));
    await waitFor(() => expect(screen.getByText('Gemini gateway unavailable')).toBeInTheDocument());

    // Now return a vague candidate and ensure checkbox selecting without deadline blocks confirm
    mockedService.extractPromises.mockResolvedValueOnce({
      grievance_id: 'grv-1',
      public_reference: 'GRV-2026-WTR001',
      extraction_source: 'DETERMINISTIC_FALLBACK',
      ai_available: false,
      privacy_mode_local_only: false,
      reference_timestamp: '2026-12-30T10:00:00Z',
      timezone_used: 'Asia/Kolkata',
      rejected_count: 0,
      rejected_items: [],
      security_warnings: [],
      advisory_notice: 'Advisory only.',
      candidates: [
        {
          temp_id: 'v1',
          kind: 'VAGUE',
          action_text: 'Look into it soon',
          source_quote: 'We will look into it soon',
          proposed_due_at: null,
          responsible_authority: 'Water Supply Department',
          needs_clarification: true,
          clarification_prompt: 'Please specify an exact date.',
          validation_flags: ['VAGUE_DEADLINE'],
        },
      ],
    });
    fireEvent.click(screen.getByText('Analyze Response'));
    await waitFor(() => expect(screen.getByText('Needs Clarification')).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText('Include'));
    fireEvent.click(screen.getByText('Confirm Selected Commitments'));
    expect(
      screen.getByText('Every selected commitment must have an explicit deadline before confirming.')
    ).toBeInTheDocument();
  });

  it('shows accountability indicators, preserves original deadline on revision, and restricts cancel to supervisor', async () => {
    const revised = makePromise({
      revision_count: 2,
      version: 3,
      due_at: '2027-01-03T10:00:00Z',
      indicators: {
        overdue_within_grievance_sla: false,
        original_deadline_missed: true,
        original_missed_despite_revision: true,
        repeated_revisions: true,
        repeated_revision_threshold: 2,
        hours_remaining: 48,
        grievance_due_at: '2027-01-04T10:00:00Z',
        grievance_original_due_at: '2027-01-04T10:00:00Z',
        grievance_status: 'IN_PROGRESS',
        grievance_within_sla: true,
        explanation: [],
      },
    });
    mockedService.listGrievancePromises.mockResolvedValue(makeListResponse([revised]));
    mockedService.reviseDeadline.mockResolvedValueOnce(revised);

    const { rerender } = renderWithProviders(
      <PromiseListPanel
        grievanceId="grv-1"
        grievanceRef="GRV-2026-WTR001"
        mode="officer"
        authRole="OFFICER"
      />
    );
    await waitFor(() =>
      expect(screen.getByText('Original Deadline Missed Despite Revision')).toBeInTheDocument()
    );
    expect(screen.getByText(/Repeated Revisions/i)).toBeInTheDocument();
    expect(screen.queryByText('Cancel Commitment')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Revise Deadline'));
    fireEvent.change(screen.getByLabelText(/Mandatory Reason/i), {
      target: { value: 'Water tanker vehicle delayed in maintenance.' },
    });
    fireEvent.click(screen.getByText('Save Changes'));
    await waitFor(() => expect(mockedService.reviseDeadline).toHaveBeenCalledTimes(1));
    expect(mockedService.reviseDeadline.mock.calls[0][1].expected_version).toBe(3);

    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <PromiseListPanel
            grievanceId="grv-1"
            grievanceRef="GRV-2026-WTR001"
            mode="officer"
            authRole="SUPERVISOR"
          />
        </LanguageProvider>
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByText('Cancel Commitment')).toBeInTheDocument());
  });

  it('keeps citizen tracking strictly read-only with no management controls', async () => {
    mockedService.listGrievancePromises.mockResolvedValueOnce(makeListResponse([makePromise()]));
    renderWithProviders(
      <PromiseListPanel
        grievanceId="grv-1"
        grievanceRef="GRV-2026-WTR001"
        mode="citizen"
        authRole="CITIZEN"
      />
    );

    await waitFor(() => expect(screen.getByText('Arrange a water tanker')).toBeInTheDocument());
    expect(screen.getByText('Overdue (Grievance Within SLA)')).toBeInTheDocument();
    expect(screen.queryByText('Extract Commitments')).not.toBeInTheDocument();
    expect(screen.queryByText('Revise Deadline')).not.toBeInTheDocument();
    expect(screen.queryByText('Mark Fulfilled')).not.toBeInTheDocument();
    expect(screen.queryByText('Cancel Commitment')).not.toBeInTheDocument();
  });

  it('renders department and district monitoring with breakdown and sweep trigger', async () => {
    const monResp: PromiseMonitoringResponse = {
      scope: 'district',
      generated_at: '2026-12-30T10:00:00Z',
      stats: {
        total_confirmed: 3,
        pending_count: 1,
        approaching_count: 0,
        overdue_count: 1,
        fulfilled_count: 1,
        revised_count: 1,
        repeated_revision_count: 0,
        cancelled_count: 0,
        original_deadline_missed_count: 1,
        original_missed_despite_revision_count: 0,
        overdue_within_grievance_sla_count: 1,
        fulfilment_rate_pct: 33.3,
        original_deadline_compliance_pct: 50.0,
        current_deadline_compliance_pct: 50.0,
        fulfilment_denominator: 3,
        original_compliance_denominator: 2,
        current_compliance_denominator: 2,
      },
      definitions: {
        fulfilment_rate_formula: 'fulfilled / (total - cancelled) * 100',
        original_deadline_compliance_formula: 'orig',
        current_deadline_compliance_formula: 'curr',
        repeated_revision_threshold: 2,
        approaching_window_hours: 24,
      },
      department_breakdown: [
        {
          department_id: 'D01',
          department_name: 'Water Supply Department',
          stats: {
            total_confirmed: 3,
            pending_count: 1,
            approaching_count: 0,
            overdue_count: 1,
            fulfilled_count: 1,
            revised_count: 1,
            repeated_revision_count: 0,
            cancelled_count: 0,
            original_deadline_missed_count: 1,
            original_missed_despite_revision_count: 0,
            overdue_within_grievance_sla_count: 1,
            fulfilment_rate_pct: 33.3,
            original_deadline_compliance_pct: 50.0,
            current_deadline_compliance_pct: 50.0,
            fulfilment_denominator: 3,
            original_compliance_denominator: 2,
            current_compliance_denominator: 2,
          },
        },
      ],
      attention_queue: [makePromise()],
      has_more_queue: false,
    };
    mockedService.getDistrictMonitoring.mockResolvedValueOnce(monResp);
    mockedService.triggerSweep.mockResolvedValueOnce({
      scanned_count: 2,
      approaching_alerts_created: 0,
      overdue_alerts_created: 1,
      skipped_already_alerted: 1,
      errors_count: 0,
      delivery_mode: 'SIMULATED_ONLY',
      completed_at: '2026-12-30T10:05:00Z',
    });
    mockedService.getDistrictMonitoring.mockResolvedValueOnce(monResp);

    renderWithProviders(
      <PromiseMonitoringPanel scope="district" canRunSweep canCancel />
    );

    await waitFor(() => expect(screen.getByText('District Promise Accountability')).toBeInTheDocument());
    expect(screen.getByText('Water Supply Department')).toBeInTheDocument();
    expect(screen.getAllByText('33.3%').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('GRV-2026-WTR001')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Check Deadlines Now'));
    await waitFor(() => expect(mockedService.triggerSweep).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.getByText(
          'Scanned 2 commitments. New overdue alerts: 1. New approaching alerts: 0. Simulated delivery only.'
        )
      ).toBeInTheDocument()
    );
  });

  it('handles UTC/naive/IST timezone round-trips accurately across year boundaries', () => {
    // 2027-01-01 18:29:00 UTC == 2027-01-01 11:59 pm IST
    expect(formatIstDateTime('2027-01-01T18:29:00Z')).toMatch(/01 Jan 2027.*11:59 pm IST/i);
    // Legacy naive UTC timestamp from SQLite still renders as 11:59 pm IST (NOT 6:29 pm IST!)
    expect(formatIstDateTime('2027-01-01T18:29:00')).toMatch(/01 Jan 2027.*11:59 pm IST/i);
    // 2027-01-02 00:17:00 UTC == 2027-01-02 05:47 am IST
    expect(formatIstDateTime('2027-01-02T00:17:00Z')).toMatch(/02 Jan 2027.*05:47 am IST/i);
    // datetime-local round-trip explicitly in IST (+05:30)
    expect(toIstDatetimeLocalValue('2027-01-01T18:29:00Z')).toBe('2027-01-01T23:59');
    expect(istDatetimeLocalToUtcIso('2027-01-06T10:00')).toBe('2027-01-06T04:30:00.000Z');
    // Year boundary crossing: 2026-12-31 18:30 UTC == 2027-01-01 00:00 IST
    expect(toIstDatetimeLocalValue('2026-12-31T18:30:00Z')).toBe('2027-01-01T00:00');
    // Sweep summary localization in EN / HI / MR
    expect(
      formatSweepSummary(getPromiseCopy('hi'), { scanned: 3, overdue: 0, approaching: 0 })
    ).toContain('कुल 3 वचन जांचे गए');
    expect(
      formatSweepSummary(getPromiseCopy('mr'), { scanned: 3, overdue: 0, approaching: 0 })
    ).toContain('एकूण 3 वचने तपासली गेली');
  });

  it('handles API error retry state and supports Hindi/Marathi copy', async () => {
    mockedService.listGrievancePromises.mockRejectedValueOnce(new Error('Network offline'));
    renderWithProviders(
      <PromiseListPanel
        grievanceId="grv-1"
        grievanceRef="GRV-2026-WTR001"
        mode="citizen"
        authRole="CITIZEN"
      />
    );
    await waitFor(() => expect(screen.getByText('Network offline')).toBeInTheDocument());

    mockedService.listGrievancePromises.mockResolvedValueOnce(makeListResponse([]));
    fireEvent.click(screen.getByText('Retry'));
    await waitFor(() => expect(screen.getByText('No Confirmed Commitments Yet')).toBeInTheDocument());

    expect(getPromiseCopy('hi').title).toContain('नागरिक वचन ट्रैकर');
    expect(getPromiseCopy('mr').title).toContain('नागरी वचन ट्रॅकर');
  });
});
