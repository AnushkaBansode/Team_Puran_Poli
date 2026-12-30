import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { CitizenDashboardPage } from '../pages/citizen/CitizenDashboardPage';
import { CitizenClarificationCard } from '../components/silent-citizens/CitizenClarificationCard';
import { SilentCitizensPanel } from '../components/silent-citizens/SilentCitizensPanel';
import { saveCitizenReference } from '../services/apiClient';
import { resetOfflineDbHandleForTests } from '../services/offlineDb';
import { saveIntakeDraft } from '../services/offlineDraftService';
import { enqueueOfflineSubmission } from '../services/offlineOutboxService';
import type { GrievanceCase, SupportedLanguage } from '../types/grievance';

function makeWaitingGrievance(overrides: Partial<GrievanceCase> = {}): GrievanceCase {
  return {
    grievance_id: 'grv-clarify-1',
    public_reference: 'GRV-2026-CLARIFY',
    language: 'en',
    original_text: 'Low water pressure in Lane 4 since Tuesday.',
    normalised_text: 'Low water pressure in Lane 4 since Tuesday.',
    description: 'Low water pressure in Lane 4 since Tuesday.',
    category_id: 'C001',
    category_label: 'Water Supply',
    subcategory_label: 'Low water pressure',
    department_id: 'D002',
    department_name: 'Water Supply Department',
    assignee_id: 'officer_water_01',
    broad_location_taluka: 'Nanded',
    broad_location_locality: 'Shivaji Nagar',
    urgency: 'high',
    status: 'WAITING_FOR_CITIZEN',
    created_at: '2026-12-28T09:00:00Z',
    due_at: '2027-01-02T09:00:00Z',
    waiting_for_citizen_since: '2026-12-29T10:00:00Z',
    citizen_last_responded_at: null,
    follow_up_stage: 2,
    next_follow_up_at: '2026-12-31T10:00:00Z',
    silence_status: 'FINAL_NOTICE_SENT',
    follow_ups: [
      {
        follow_up_id: 'fu-1',
        grievance_id: 'grv-clarify-1',
        public_reference: 'GRV-2026-CLARIFY',
        reminder_stage: 1,
        event_type: 'REMINDER_1',
        notification_channel: 'IN_APP',
        notified_at: '2026-12-29T18:00:00Z',
        citizen_responded_at: null,
        delivery_status: 'DELIVERED',
        created_at: '2026-12-29T18:00:00Z',
      },
      {
        follow_up_id: 'fu-2',
        grievance_id: 'grv-clarify-1',
        public_reference: 'GRV-2026-CLARIFY',
        reminder_stage: 2,
        event_type: 'FINAL_NOTICE',
        notification_channel: 'IN_APP',
        notified_at: '2026-12-30T18:00:00Z',
        citizen_responded_at: null,
        delivery_status: 'DELIVERED',
        created_at: '2026-12-30T18:00:00Z',
      },
    ],
    sensitive: false,
    identity_hiding: false,
    complainant_display: 'Citizen Session',
    root_incident_id: null,
    ai_summary: 'Low water pressure in Lane 4 since Tuesday.',
    confidence: 0.91,
    policy: {
      decision: 'AUTO_ELIGIBLE',
      reason_codes: [],
      sensitive: false,
      identity_hiding: false,
      auto_close_blocked: false,
      human_review_required: false,
      explanation: 'Routed to Water Supply Department',
    },
    explainability: {
      category_reason: 'Water supply complaint',
      department_reason: 'Matches D002 scope',
      sensitivity_reason: 'No sensitivity flags',
      duplicate_reason: 'No duplicate match',
      priority_sla_reason: 'High urgency residential water disruption',
      confidence: 0.91,
      supporting_evidence: ['Intake summary matched Water Supply'],
    },
    sla_prediction: {
      predicted_risk: 0.25,
      risk_band: 'MEDIUM',
      predicted_resolution_hours: 36,
      due_at: '2027-01-02T09:00:00Z',
      remaining_hours: 36,
      model_version: 'v1',
      drivers: [],
      escalation_triggered: false,
      recommended_action: 'Follow up with citizen',
    },
    status_history: [
      {
        status: 'WAITING_FOR_CITIZEN',
        timestamp: '2026-12-29T10:00:00Z',
        actor_type: 'OFFICER',
        note: 'Please confirm the nearest municipal overhead tank landmark and lane number.',
      },
    ],
    notifications: [],
    audit_events: [],
    precedents: [],
    duplicate_candidates: [],
    workflow_trace: [],
    langsmith_trace_url: null,
    ...overrides,
  };
}

function renderWithLanguage(ui: React.ReactNode, language: SupportedLanguage = 'en') {
  window.localStorage.setItem('mastermind_lang', language);
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

describe('Extension 05 Phase 4: Citizen Clarification Response, Dashboard Offline UX & Oversight', () => {
  const originalFetch = globalThis.fetch;
  let onlineFlag = true;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetOfflineDbHandleForTests();
    onlineFlag = true;
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => onlineFlag,
    });
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({
        actorId: 'cit-phase4-1',
        sessionId: 'sess-phase4-1',
        accessToken: 'cit-jwt-phase4',
      })
    );
    window.sessionStorage.setItem('mastermind_role_auth_SUPERVISOR', 'sup-jwt-phase4');
    window.sessionStorage.setItem(
      'mastermind_role_meta_SUPERVISOR',
      JSON.stringify({
        role: 'SUPERVISOR',
        actorId: 'district-admin-1',
        departmentId: null,
      })
    );
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'off-jwt-phase4');
    window.sessionStorage.setItem(
      'mastermind_role_meta_OFFICER',
      JSON.stringify({
        role: 'OFFICER',
        actorId: 'officer_water_01',
        departmentId: 'D002',
      })
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('displays clarification prompt, reminder history, and submits citizen response with Idempotency-Key', async () => {
    const mockFetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/citizen-response')) {
        const updatedGrievance = makeWaitingGrievance({
          status: 'ASSIGNED',
          silence_status: 'RESPONDED',
          citizen_last_responded_at: '2026-12-30T20:00:00Z',
        });
        return new Response(
          JSON.stringify({
            grievance: updatedGrievance,
            follow_up: {
              follow_up_id: 'fu-3',
              grievance_id: 'grv-clarify-1',
              public_reference: 'GRV-2026-CLARIFY',
              reminder_stage: 2,
              event_type: 'CITIZEN_RESPONDED',
              notification_channel: 'IN_APP',
              citizen_responded_at: '2026-12-30T20:00:00Z',
              delivery_status: 'RESPONDED',
              created_at: '2026-12-30T20:00:00Z',
            },
            replayed: false,
            previous_status: 'WAITING_FOR_CITIZEN',
            new_status: 'ASSIGNED',
            resumed: true,
            security_warnings: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const onUpdated = vi.fn();
    renderWithLanguage(
      <CitizenClarificationCard
        grievance={makeWaitingGrievance()}
        language="en"
        onGrievanceUpdated={onUpdated}
      />
    );

    expect(
      screen.getByText(/Please confirm the nearest municipal overhead tank landmark and lane number/i)
    ).toBeInTheDocument();
    expect(screen.getByText('First Reminder Sent')).toBeInTheDocument();
    expect(screen.getByText('Second / Final Reminder Sent')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Your Clarification Response'), {
      target: { value: 'Near Zilla Parishad Overhead Tank, Lane 4.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Clarification Response/i }));

    await waitFor(() => {
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });

    const responseCall = mockFetch.mock.calls.find(([url]) =>
      String(url).includes('/api/grievances/GRV-2026-CLARIFY/citizen-response')
    );
    expect(responseCall).toBeDefined();
    const headers = new Headers(responseCall?.[1]?.headers);
    expect(headers.get('Idempotency-Key')).toBeTruthy();
    expect(screen.getByText(/Updated status: ASSIGNED/i)).toBeInTheDocument();
  });

  it('prevents submitting clarification response offline and retains consistent guidance', async () => {
    onlineFlag = false;
    renderWithLanguage(
      <CitizenClarificationCard
        grievance={makeWaitingGrievance({ silence_status: 'PROLONGED_SILENCE' })}
        language="en"
        onGrievanceUpdated={vi.fn()}
      />
    );

    expect(screen.getByText(/Marked for supervisor attention due to prolonged response delay/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your Clarification Response'), {
      target: { value: 'Tank road opposite primary school.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Clarification Response/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/You appear to be offline/i);
    });
  });

  it('shows Saved Offline Draft, pending Outbox item, and Action-Needed clarification card on Citizen Dashboard', async () => {
    onlineFlag = false;
    window.sessionStorage.removeItem('mastermind_role_auth_SUPERVISOR');
    window.sessionStorage.removeItem('mastermind_role_meta_SUPERVISOR');
    window.sessionStorage.removeItem('mastermind_role_auth_OFFICER');
    window.sessionStorage.removeItem('mastermind_role_meta_OFFICER');
    saveCitizenReference('GRV-2026-CLARIFY');

    await saveIntakeDraft({
      mode: 'text',
      rawText: 'Streetlight outage near Vazirabad Chowk pole 12',
      voiceTranscript: '',
      languageHint: 'en',
      categoryId: 'C003',
      broadLocationTaluka: 'Nanded',
      broadLocationLocality: 'Vazirabad',
      urgency: 'medium',
      landmarkNote: 'Near Post Office',
      answers: {},
      clientCapturedAt: '2026-12-30T11:00:00Z',
    });
    await enqueueOfflineSubmission({
      idempotencyKey: 'off-dash-1',
      text: 'Drain overflow near bus stand queued offline',
      languageHint: 'en',
      intakeMode: 'text',
      clientCapturedAt: '2026-12-30T11:05:00Z',
      confirmed: true,
      draft: {
        category_id: 'C002',
        description: 'Drain overflow near bus stand queued offline',
        broad_location_taluka: 'Nanded',
        broad_location_locality: 'Bus Stand',
        urgency: 'high',
        contact_preference: 'in_app',
        answers: {},
      },
    });

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/grievances/GRV-2026-CLARIFY')) {
        return new Response(JSON.stringify(makeWaitingGrievance()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/notifications')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;

    renderWithLanguage(<CitizenDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText(/Saved Offline Draft \(SAVED_LOCALLY\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Streetlight outage near Vazirabad Chowk/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Action Needed — Officer Clarification Requested/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /Respond Now/i })).toHaveAttribute(
      'href',
      '/citizen/track-grievance/GRV-2026-CLARIFY'
    );
    expect(screen.getByText(/1 Pending sync/i)).toBeInTheDocument();
  });

  it('allows District Admin to filter silent follow-ups and run follow-up sweep', async () => {
    const mockFetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/grievances/silent-followups')) {
        return new Response(
          JSON.stringify([
            makeWaitingGrievance({
              public_reference: 'GRV-2026-PROLONGED',
              silence_status: 'PROLONGED_SILENCE',
              follow_up_stage: 3,
            }),
            makeWaitingGrievance({
              grievance_id: 'grv-await-2',
              public_reference: 'GRV-2026-AWAIT',
              department_id: 'D021',
              department_name: 'Public Works Department',
              silence_status: 'AWAITING_RESPONSE',
              follow_up_stage: 0,
            }),
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/dashboard/silent-citizens/sweep')) {
        return new Response(
          JSON.stringify({
            scanned_count: 4,
            first_reminders_sent: 1,
            second_reminders_sent: 1,
            prolonged_silence_marked: 1,
            skipped_protected: 1,
            errors_count: 0,
            completed_at: '2026-12-30T21:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    renderWithLanguage(
      <SilentCitizensPanel language="en" canTriggerSweep={true} authRole="SUPERVISOR" />
    );

    await waitFor(() => {
      expect(screen.getByText('GRV-2026-PROLONGED')).toBeInTheDocument();
      expect(screen.getByText('GRV-2026-AWAIT')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Run Follow-Up Sweep/i }));

    await waitFor(() => {
      expect(screen.getByText(/Silent-citizen sweep complete:/i)).toBeInTheDocument();
      expect(screen.getByText(/Scanned: 4/i)).toBeInTheDocument();
      expect(screen.getByText(/Protected Skipped: 1/i)).toBeInTheDocument();
    });
  });

  it('hides follow-up sweep control for department-scoped staff and supports Hindi/Marathi copy', async () => {
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      return new Response(
        JSON.stringify([
          makeWaitingGrievance({
            public_reference: 'GRV-2026-DEPT',
            department_id: 'D002',
            silence_status: 'PROLONGED_SILENCE',
          }),
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const { unmount } = renderWithLanguage(
      <SilentCitizensPanel
        language="hi"
        canTriggerSweep={false}
        authRole="OFFICER"
        lockedDepartmentId="D002"
      />,
      'hi'
    );

    await waitFor(() => {
      expect(screen.getByText('GRV-2026-DEPT')).toBeInTheDocument();
    });
    expect(screen.getByText('मौन नागरिक और फ़ॉलो-अप निगरानी')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /स्वीप/i })).not.toBeInTheDocument();
    unmount();

    renderWithLanguage(
      <CitizenClarificationCard
        grievance={makeWaitingGrievance()}
        language="mr"
        onGrievanceUpdated={vi.fn()}
      />,
      'mr'
    );
    expect(screen.getByText('स्पष्टीकरण विनंती — नागरिकाचे उत्तर आवश्यक')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'स्पष्टीकरण पाठवा' })).toBeInTheDocument();
  });
});
