import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { CitizenIntakePage } from '../pages/CitizenIntakePage';
import { resetOfflineDbHandleForTests } from '../services/offlineDb';
import { loadIntakeDraft, saveIntakeDraft } from '../services/offlineDraftService';
import {
  enqueueOfflineSubmission,
  listOfflineOutboxItems,
  syncPendingOutbox,
  syncSingleOutboxItem,
} from '../services/offlineOutboxService';

function renderIntakePage() {
  return render(
    <ThemeProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={['/citizen/register-grievance']}>
          <CitizenIntakePage />
        </MemoryRouter>
      </LanguageProvider>
    </ThemeProvider>
  );
}

const SAMPLE_CATEGORIES = [
  {
    category_id: 'C001',
    category: 'Roads and Infrastructure',
    subcategory: 'Potholes / damaged roads',
    responsible_department_id: 'D021',
    default_assignee: 'Road Inspection Cell - Duty Officer (Demo)',
    sla_days: 3,
    sensitive: false,
    identity_hiding: false,
    default_priority: 'HIGH',
    auto_resolution_allowed: true,
  },
];

describe('Extension 05 Phase 3: Connectivity, Offline Drafts & Outbox Queue', () => {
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
        actorId: 'cit-offline-1',
        sessionId: 'sess-offline-1',
        accessToken: 'cit-secret-jwt-token',
      })
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('saves local draft without storing auth tokens and restores it after refresh', async () => {
    const saved = await saveIntakeDraft({
      mode: 'text',
      rawText: 'Severe pothole near Degloor Naka Chowk',
      voiceTranscript: '',
      languageHint: 'en',
      categoryId: 'C001',
      broadLocationTaluka: 'Nanded',
      broadLocationLocality: 'Degloor Naka',
      urgency: 'high',
      landmarkNote: 'Near Traffic Signal',
      answers: {
        landmark: 'Central Signal',
        accessToken: 'SHOULD_NOT_BE_PERSISTED',
        password: 'SHOULD_NOT_BE_PERSISTED',
      },
      clientCapturedAt: '2026-12-30T19:00:00Z',
    });

    expect(saved.syncState).toBe('SAVED_LOCALLY');
    expect((saved.answers as Record<string, unknown>).accessToken).toBeUndefined();
    expect((saved.answers as Record<string, unknown>).password).toBeUndefined();

    const loaded = await loadIntakeDraft();
    expect(loaded?.rawText).toBe('Severe pothole near Degloor Naka Chowk');

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/categories')) {
        return new Response(JSON.stringify(SAMPLE_CATEGORIES), { status: 200 });
      }
      if (url.endsWith('/api/policies/active-schema')) {
        return new Response(
          JSON.stringify({
            version_number: 4,
            version_label: 'V4',
            description: 'V4',
            activated_at: null,
            departments: [],
            categories: [],
            fields: [],
            local_rules: [],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    }) as unknown as typeof fetch;

    renderIntakePage();

    await waitFor(() => {
      expect(screen.getByDisplayValue('Severe pothole near Degloor Naka Chowk')).toBeInTheDocument();
    });
    expect(screen.getAllByText(/SAVED_LOCALLY/i).length).toBeGreaterThanOrEqual(1);
  });

  it('queues offline grievance submission, detects reconnection, syncs once idempotently, and clears pending queue', async () => {
    onlineFlag = false;
    const syncedHeaders: Array<string | null> = [];
    const capturedTimestamps: Array<string | null> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/categories')) {
        return new Response(JSON.stringify(SAMPLE_CATEGORIES), { status: 200 });
      }
      if (url.endsWith('/api/policies/active-schema')) {
        return new Response(JSON.stringify({ detail: 'offline' }), { status: 503 });
      }
      if (url.endsWith('/api/intake/offline-sync')) {
        const headers = new Headers(init?.headers);
        const parsedBody = JSON.parse(String(init?.body || '{}')) as {
          client_captured_at?: string;
        };
        syncedHeaders.push(headers.get('Idempotency-Key'));
        capturedTimestamps.push(parsedBody.client_captured_at ?? null);
        return new Response(
          JSON.stringify({
            sync_status: 'SYNCED',
            replayed: false,
            idempotency_key: headers.get('Idempotency-Key'),
            client_captured_at: parsedBody.client_captured_at ?? null,
            synced_at: '2026-12-30T19:05:00Z',
            confirmation: {
              public_reference: 'GRV-2026-OFF001',
              grievance_id: 'grv-off-001',
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    }) as unknown as typeof fetch;

    renderIntakePage();

    expect(screen.getByText(/Offline Mode/i)).toBeInTheDocument();
    const textarea = screen.getByRole('textbox', { name: /Describe Your Grievance/i });
    fireEvent.change(textarea, {
      target: { value: 'Blocked drainage near Vazirabad market causing stagnation.' },
    });
    const confirmBox = screen.getByRole('checkbox');
    fireEvent.click(confirmBox);

    fireEvent.click(screen.getByRole('button', { name: /Queue Offline Grievance/i }));

    await waitFor(async () => {
      const queued = await listOfflineOutboxItems();
      expect(queued).toHaveLength(1);
      expect(queued[0].syncState).toBe('PENDING_SYNC');
      expect(queued[0].idempotencyKey).toMatch(/^offsync-/);
      expect(queued[0].clientCapturedAt).toBeTruthy();
    });

    expect(screen.getByText(/1 Pending sync/i)).toBeInTheDocument();

    // Simulate network reconnection without refreshing the page
    onlineFlag = true;
    fireEvent(window, new Event('online'));

    await waitFor(async () => {
      const remaining = await listOfflineOutboxItems();
      expect(remaining).toHaveLength(0);
    });

    expect(syncedHeaders).toHaveLength(1);
    expect(capturedTimestamps[0]).toBeTruthy();
    expect(screen.getByText(/GRV-2026-OFF001/)).toBeInTheDocument();
  });

  it('retains item as SYNC_FAILED on error or expired session and reuses same Idempotency-Key on retry', async () => {
    let attempt = 0;
    const seenKeys: Array<string | null> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/intake/offline-sync')) {
        attempt += 1;
        const headers = new Headers(init?.headers);
        seenKeys.push(headers.get('Idempotency-Key'));
        if (attempt === 1) {
          return new Response(JSON.stringify({ detail: 'Transient gateway failure' }), {
            status: 503,
          });
        }
        return new Response(
          JSON.stringify({
            sync_status: 'REPLAYED',
            replayed: true,
            idempotency_key: headers.get('Idempotency-Key'),
            client_captured_at: '2026-12-30T19:00:00Z',
            synced_at: '2026-12-30T19:06:00Z',
            confirmation: {
              public_reference: 'GRV-2026-RETRY1',
              grievance_id: 'grv-retry-1',
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
    }) as unknown as typeof fetch;

    const item = await enqueueOfflineSubmission({
      idempotencyKey: 'offsync-fixed-retry-key',
      text: 'Broken water main near Shivaji Nagar.',
      languageHint: 'en',
      intakeMode: 'text',
      clientCapturedAt: '2026-12-30T19:00:00Z',
      confirmed: true,
      draft: {
        category_id: 'C001',
        broad_location_taluka: 'Nanded',
        broad_location_locality: 'Shivaji Nagar',
        urgency: 'high',
      },
    });

    const first = await syncPendingOutbox();
    expect(first.failedCount).toBe(1);
    expect(first.syncedCount).toBe(0);

    const retained = await listOfflineOutboxItems();
    expect(retained).toHaveLength(1);
    expect(retained[0].syncState).toBe('SYNC_FAILED');
    expect(retained[0].attemptCount).toBe(1);
    expect(retained[0].idempotencyKey).toBe('offsync-fixed-retry-key');

    const second = await syncSingleOutboxItem(item.id);
    expect(second.ok).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.publicReference).toBe('GRV-2026-RETRY1');
    expect(seenKeys).toEqual(['offsync-fixed-retry-key', 'offsync-fixed-retry-key']);

    const afterRetry = await listOfflineOutboxItems();
    expect(afterRetry).toHaveLength(0);
  });
});
