import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../context/LanguageContext';
import { CitizenEvidenceUpload } from '../components/field-verification/CitizenEvidenceUpload';
import { EvidenceImagePreview } from '../components/field-verification/EvidenceImagePreview';
import { FieldVerificationPanel } from '../components/field-verification/FieldVerificationPanel';
import { FieldVerificationReviewCard } from '../components/field-verification/FieldVerificationReviewCard';
import { formatVerificationReasonCode, getFieldVerificationCopy } from '../i18n/fieldVerificationCopy';
import { fieldVerificationService } from '../services/fieldVerificationService';
import type {
  EvidencePublicOut,
  FieldVerificationResult,
  ResolutionGateEvaluation,
} from '../types/fieldVerification';

function wrapWithLang(node: React.ReactNode, initialLang: 'en' | 'hi' | 'mr' = 'en') {
  window.localStorage.setItem('mastermind_lang', initialLang);
  return render(
    <MemoryRouter>
      <LanguageProvider>{node}</LanguageProvider>
    </MemoryRouter>
  );
}

const SAMPLE_BEFORE: EvidencePublicOut = {
  evidence_id: 'ev-before-1',
  grievance_id: 'grv-1',
  public_reference: 'GRV-2026-FV1',
  evidence_role: 'BEFORE',
  evidence_version: 1,
  is_active: true,
  uploaded_by_actor_type: 'CITIZEN',
  uploaded_at: '2026-12-20T09:00:00Z',
  mime_type: 'image/jpeg',
  image_format: 'JPEG',
  file_size_bytes: 120000,
  width: 800,
  height: 600,
  sha256_prefix: 'abcdef123456',
  has_capture_timestamp: false,
  captured_at: null,
  has_gps: false,
  gps_lat: null,
  gps_lon: null,
  quality_issues: [],
  metadata_masked: false,
  content_endpoint: '/api/evidence/ev-before-1/content',
};

const SAMPLE_AFTER: EvidencePublicOut = {
  ...SAMPLE_BEFORE,
  evidence_id: 'ev-after-1',
  evidence_role: 'AFTER',
  uploaded_by_actor_type: 'OFFICER',
  uploaded_at: '2026-12-21T10:00:00Z',
  has_capture_timestamp: true,
  captured_at: '2026-12-21T09:50:00Z',
  has_gps: true,
  gps_lat: 19.15,
  gps_lon: 77.31,
};

const SAMPLE_SUSPICIOUS_VER: FieldVerificationResult = {
  verification_id: 'ver-1111-2222',
  grievance_id: 'grv-1',
  public_reference: 'GRV-2026-FV1',
  policy_version: 'V3',
  evidence_mode: 'before_after',
  before_evidence_id: 'ev-before-1',
  before_evidence_version: 1,
  after_evidence_id: 'ev-after-1',
  after_evidence_version: 1,
  idempotency_key: 'idem-1',
  outcome: 'HUMAN_REVIEW_REQUIRED',
  human_review_required: true,
  additional_evidence_required: false,
  ai_assessment_status: 'UNAVAILABLE_FALLBACK',
  matched: [],
  appeared_changed: [],
  suspicious: [
    {
      code: 'BEFORE_AFTER_IDENTICAL',
      category: 'SUSPICIOUS',
      severity: 'SUSPICIOUS',
      summary: 'AFTER photo has the exact same SHA-256 hash as BEFORE photo.',
      details: {},
    },
  ],
  uncertain: [
    {
      code: 'MISSING_EXIF_TIMESTAMP',
      category: 'UNCERTAIN',
      severity: 'WARNING',
      summary: 'Capture timestamp missing from BEFORE photo (uncertainty, not misconduct).',
      details: {},
    },
  ],
  missing_evidence: [],
  supporting_reasons: ['Exact photo match detected; routed to human review.'],
  similarity_matches: [
    {
      match_kind: 'BEFORE_AFTER_IDENTICAL',
      matched_evidence_id: 'ev-before-1',
      matched_grievance_ref: 'GRV-2026-FV1',
      matched_role: 'BEFORE',
      same_grievance: true,
      is_redacted: false,
      similarity_score: 1.0,
      hamming_distance: 0,
      ncc_score: null,
      matched_region: null,
      explanation: 'AFTER photo matches BEFORE photo exactly.',
    },
  ],
  distance_km_before_after: null,
  distance_km_from_reference: 0.8,
  recommended_next_action: 'Route to authorized Human Reviewer.',
  advisory_disclaimer: 'Advisory only.',
  created_by_actor_id: 'off-1',
  created_at: '2026-12-21T10:05:00Z',
};

const BLOCKED_GATE: ResolutionGateEvaluation = {
  allowed: false,
  blocking_reason_code: 'FIELD_VERIFICATION_REVIEW_REQUIRED',
  message: 'Doubtful field evidence requires authorized Human Reviewer approval.',
  requires_human_review: true,
  approval_invalidated_by_new_evidence: false,
  active_verification_id: 'ver-1111-2222',
  active_evidence_versions: { before_version: 1, after_version: 1 },
};

describe('Extension 04 — Field Verification & Anti-Spoofing Frontend', () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.sessionStorage.setItem(
      'mastermind_citizen_auth',
      JSON.stringify({ actorId: 'cit-1', sessionId: 'sess-1', accessToken: 'cit-jwt-secret' })
    );
    window.sessionStorage.setItem('mastermind_role_auth_OFFICER', 'off-jwt-secret');
    window.sessionStorage.setItem(
      'mastermind_role_meta_OFFICER',
      JSON.stringify({ role: 'OFFICER', actorId: 'off-1', departmentId: 'D001' })
    );
    window.sessionStorage.setItem('mastermind_role_auth_HUMAN_REVIEWER', 'rev-jwt-secret');
    window.sessionStorage.setItem(
      'mastermind_role_meta_HUMAN_REVIEWER',
      JSON.stringify({ role: 'HUMAN_REVIEWER', actorId: 'rev-1', departmentId: null })
    );

    let blobCounter = 0;
    URL.createObjectURL = vi.fn(() => `blob:mock-url-${++blobCounter}`);
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('validates JPEG/PNG/WebP, rejects oversized/invalid/empty files, and supports partial-failure retry', async () => {
    const onFileSelected = vi.fn();
    const onRetryExternal = vi.fn();
    const { container, rerender } = wrapWithLang(
      <CitizenEvidenceUpload
        mode="deferred"
        evidenceMode="before_after"
        selectedFile={null}
        onFileSelected={onFileSelected}
      />
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(screen.getByText(/Before & After photo verification required by active policy/i)).toBeInTheDocument();

    // Unsupported type
    const pdfFile = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [pdfFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/Only JPEG, PNG, and WebP/i);
    expect(onFileSelected).not.toHaveBeenCalled();

    // Empty file
    const emptyFile = new File([], 'empty.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [emptyFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/empty/i);

    // Oversized >5 MB
    const bigFile = new File([new Uint8Array(5 * 1024 * 1024 + 10)], 'huge.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(input, { target: { files: [bigFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/5 MB/i);

    // Valid JPEG accepted
    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'road.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(input, { target: { files: [validFile] } });
    expect(onFileSelected).toHaveBeenCalledWith(validFile);

    // Partial-failure retry banner (grievance already exists — do NOT duplicate)
    rerender(
      <MemoryRouter>
        <LanguageProvider>
          <CitizenEvidenceUpload
            mode="track"
            grievanceIdOrRef="GRV-2026-FV1"
            uploadErrorExternal="Network timeout uploading photo"
            onRetryExternal={onRetryExternal}
          />
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.getByText(/Grievance submitted — photo upload failed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retry Photo Upload/i }));
    expect(onRetryExternal).toHaveBeenCalledTimes(1);
  });

  it('fetches protected evidence via Bearer header (never in URL) and revokes Blob URL on unmount', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(url).not.toContain('jwt');
      expect(url).toContain('/api/evidence/ev-before-1/content');
      expect(headers.get('Authorization')).toBe('Bearer off-jwt-secret');
      return new Response(new Blob(['img-bytes'], { type: 'image/jpeg' }), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { unmount } = wrapWithLang(
      <EvidenceImagePreview
        evidenceId="ev-before-1"
        authRole="OFFICER"
        alt="Before test photo"
      />
    );

    await waitFor(() => {
      const img = screen.getByRole('img', { name: 'Before test photo' }) as HTMLImageElement;
      expect(img.src).toBe('blob:mock-url-1');
    });

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url-1');
  });

  it('renders Officer FieldVerificationPanel with actual findings, honest AI unavailable status, gate callback, and error handling', async () => {
    const onGateChange = vi.fn();
    let failVerify = false;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/content')) {
        return new Response(new Blob(['img'], { type: 'image/jpeg' }), { status: 200 });
      }
      if (url.includes('/evidence') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify([SAMPLE_BEFORE, SAMPLE_AFTER]), { status: 200 });
      }
      if (url.includes('/field-verification/resolution-gate')) {
        return new Response(JSON.stringify(BLOCKED_GATE), { status: 200 });
      }
      if (url.includes('/field-verification/run')) {
        if (failVerify) {
          return new Response(JSON.stringify({ detail: 'Verification service offline.' }), {
            status: 503,
          });
        }
        return new Response(JSON.stringify(SAMPLE_SUSPICIOUS_VER), { status: 200 });
      }
      if (url.includes('/field-verification/request-evidence')) {
        return new Response(
          JSON.stringify({
            grievance_id: 'grv-1',
            public_reference: 'GRV-2026-FV1',
            status: 'ADDITIONAL_EVIDENCE_REQUESTED',
            requested_items: ['CLEAR_PHOTO_OR_METADATA'],
            reason: 'Please upload a clearer outdoor view.',
            closes_grievance: false,
            requested_at: '2026-12-21T10:10:00Z',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/field-verification')) {
        return new Response(JSON.stringify([SAMPLE_SUSPICIOUS_VER]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    wrapWithLang(
      <FieldVerificationPanel
        grievanceIdOrRef="GRV-2026-FV1"
        authRole="OFFICER"
        officerRemarks="Checking repair photos"
        onGateChange={onGateChange}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Resolution gate blocked/i)).toBeInTheDocument();
    });
    expect(onGateChange).toHaveBeenCalledWith(BLOCKED_GATE);
    expect(
      screen.getByText(/AI assessment unavailable \(deterministic checks preserved\)/i)
    ).toBeInTheDocument();
    expect(screen.getAllByText(/BEFORE_AFTER_IDENTICAL/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Location information unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/Capture timestamp unavailable/i)).toBeInTheDocument();

    // Verify failure surfaces real error without fake success
    failVerify = true;
    fireEvent.click(screen.getByRole('button', { name: /Run Field Verification/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Verification service offline/i);
    });

    // Request additional evidence never closes grievance
    fireEvent.change(
      screen.getByPlaceholderText(/Explain what clearer photo/i),
      { target: { value: 'Please upload a clearer outdoor view.' } }
    );
    fireEvent.click(screen.getByRole('button', { name: /Record Evidence Request/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/Additional evidence request recorded\. Grievance was not closed\./i)
      ).toBeInTheDocument();
    });
  });

  it('handles Human Reviewer approval, HTTP 409 stale refresh, sensitive hold notice, and blocks unauthorized officer role', async () => {
    const decisionSpy = vi.spyOn(fieldVerificationService, 'submitEvidenceReviewDecision');
    let firstCall = true;
    const onDecisionRecorded = vi.fn();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/content')) {
        return new Response(new Blob(['img'], { type: 'image/jpeg' }), { status: 200 });
      }
      if (url.includes('/field-verification?latest_only=true')) {
        return new Response(
          JSON.stringify([
            firstCall
              ? SAMPLE_SUSPICIOUS_VER
              : { ...SAMPLE_SUSPICIOUS_VER, verification_id: 'ver-9999-fresh' },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/review-decision')) {
        if (firstCall) {
          firstCall = false;
          return new Response(
            JSON.stringify({ detail: 'STALE_VERIFICATION: Approval must target latest.' }),
            { status: 409 }
          );
        }
        return new Response(
          JSON.stringify({
            approval_id: 'app-1',
            grievance_id: 'grv-1',
            verification_id: 'ver-9999-fresh',
            before_evidence_id: 'ev-before-1',
            before_evidence_version: 1,
            after_evidence_id: 'ev-after-1',
            after_evidence_version: 1,
            reviewer_actor_id: 'rev-1',
            decision: 'APPROVED',
            reason: 'Reviewed fresh evidence pair.',
            decided_at: '2026-12-21T10:20:00Z',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    const view = wrapWithLang(
      <FieldVerificationReviewCard
        grievanceIdOrRef="GRV-2026-FV1"
        authRole="HUMAN_REVIEWER"
        isSensitiveOrProtected={true}
        onDecisionRecorded={onDecisionRecorded}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/ver-1111-222/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Sensitive or protected policy holds remain active/i)).toBeInTheDocument();
    expect(screen.getByText(/NEVER automatically closes/i)).toBeInTheDocument();

    // Reason too short validation
    fireEvent.click(screen.getByRole('button', { name: /Approve Evidence Pair/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 5 characters/i);

    // First attempt returns 409 -> refreshes to latest verification id
    fireEvent.change(screen.getByLabelText(/Reviewer decision reason/i), {
      target: { value: 'Reviewed fresh evidence pair.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Approve Evidence Pair/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/HTTP 409/i);
    });
    await waitFor(() => {
      expect(screen.getByText(/ver-9999-fre/i)).toBeInTheDocument();
    });

    // Second attempt succeeds pinned to refreshed ID
    fireEvent.click(screen.getByRole('button', { name: /Approve Evidence Pair/i }));
    await waitFor(() => {
      expect(screen.getByText(/Evidence review decision recorded/i)).toBeInTheDocument();
    });
    expect(onDecisionRecorded).toHaveBeenCalledTimes(1);
    view.unmount();
    decisionSpy.mockRestore();

    // Unauthorized officer role cannot see decision buttons
    wrapWithLang(
      <FieldVerificationReviewCard grievanceIdOrRef="GRV-2026-FV1" authRole="OFFICER" />
    );
    await waitFor(() => {
      expect(
        screen.getByText(/Only an authorized HUMAN_REVIEWER or District Admin/i)
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Approve Evidence Pair/i })).not.toBeInTheDocument();
  });

  it('supports EN/HI/MR translations and safe fallback for unknown reason codes', () => {
    expect(getFieldVerificationCopy('hi').outcomes.HUMAN_REVIEW_REQUIRED).toContain('मानव समीक्षा');
    expect(getFieldVerificationCopy('mr').outcomes.HUMAN_REVIEW_REQUIRED).toContain('मानवी पुनरावलोकन');
    expect(formatVerificationReasonCode('BEFORE_AFTER_IDENTICAL', 'en')).toBe(
      'BEFORE and AFTER images are identical'
    );
    expect(formatVerificationReasonCode('FUTURE_POLICY_RULE_XYZ', 'en')).toBe(
      'Future policy rule xyz'
    );
  });
});
