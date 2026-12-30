/**
 * Extension 04 — Field Verification & Anti-Spoofing TypeScript contracts.
 *
 * Strictly aligned with backend Pydantic models in:
 * - backend/app/schemas/field_verification_models.py
 * - backend/app/api/field_verification_routes.py
 */

export type EvidenceRole = 'BEFORE' | 'AFTER';

export type EvidenceMode = 'before_after' | 'officer_note' | 'legacy_optional';

export type VerificationOutcome =
  | 'PLAUSIBLE_EVIDENCE'
  | 'ADDITIONAL_EVIDENCE_REQUIRED'
  | 'HUMAN_REVIEW_REQUIRED';

export type FindingSeverity = 'INFO' | 'WARNING' | 'SUSPICIOUS' | 'UNCERTAIN';

export type FindingCategory =
  | 'MATCHED'
  | 'CHANGED'
  | 'SUSPICIOUS'
  | 'UNCERTAIN'
  | 'MISSING_EVIDENCE';

export type AiAssessmentStatus =
  | 'NOT_INVOKED'
  | 'MOCKED'
  | 'COMPLETED'
  | 'BLOCKED_PRIVACY'
  | 'UNAVAILABLE_FALLBACK'
  | 'FAILED_FALLBACK';

export type EvidenceReviewDecision = 'APPROVED' | 'REASSIGNED' | 'INFO_REQUESTED' | 'REJECTED';

export type EvidenceRequestTarget = 'OFFICER_AFTER' | 'CITIZEN_BEFORE' | 'BOTH';

export interface EvidencePublicOut {
  evidence_id: string;
  grievance_id: string;
  public_reference: string;
  evidence_role: EvidenceRole;
  evidence_version: number;
  is_active: boolean;
  uploaded_by_actor_type: string;
  uploaded_at: string;
  mime_type: string;
  image_format: 'PNG' | 'JPEG' | 'WEBP' | 'BMP';
  file_size_bytes: number;
  width: number;
  height: number;
  sha256_prefix: string;
  has_capture_timestamp: boolean;
  captured_at: string | null;
  has_gps: boolean;
  gps_lat: number | null;
  gps_lon: number | null;
  quality_issues: string[];
  metadata_masked: boolean;
  content_endpoint: string;
}

export interface SimilarityMatch {
  match_kind:
    | 'EXACT_SHA256'
    | 'NEAR_DUPLICATE_HASH'
    | 'POTENTIAL_CROP_SUBHASH'
    | 'POTENTIAL_CROP_NCC'
    | 'BEFORE_AFTER_IDENTICAL'
    | 'BEFORE_AFTER_UNCHANGED';
  matched_evidence_id: string | null;
  matched_grievance_ref: string;
  matched_role: EvidenceRole | null;
  same_grievance: boolean;
  is_redacted: boolean;
  similarity_score: number;
  hamming_distance: number | null;
  ncc_score: number | null;
  matched_region: string | null;
  explanation: string;
}

export interface VerificationFinding {
  code: string;
  category: FindingCategory;
  severity: FindingSeverity;
  summary: string;
  details: Record<string, unknown>;
}

export interface FieldVerificationResult {
  verification_id: string;
  grievance_id: string;
  public_reference: string;
  policy_version: string;
  evidence_mode: EvidenceMode;
  before_evidence_id: string | null;
  before_evidence_version: number | null;
  after_evidence_id: string | null;
  after_evidence_version: number | null;
  idempotency_key: string | null;
  outcome: VerificationOutcome;
  human_review_required: boolean;
  additional_evidence_required: boolean;
  ai_assessment_status: AiAssessmentStatus;
  linked_review_id?: string | null;
  matched: VerificationFinding[];
  appeared_changed: VerificationFinding[];
  suspicious: VerificationFinding[];
  uncertain: VerificationFinding[];
  missing_evidence: string[];
  supporting_reasons: string[];
  similarity_matches: SimilarityMatch[];
  distance_km_before_after: number | null;
  distance_km_from_reference: number | null;
  recommended_next_action: string;
  advisory_disclaimer: string;
  created_by_actor_id: string;
  created_at: string;
}

export interface ReviewApprovalRecord {
  approval_id: string;
  grievance_id: string;
  verification_id: string;
  linked_review_id?: string | null;
  before_evidence_id: string | null;
  before_evidence_version: number | null;
  after_evidence_id: string | null;
  after_evidence_version: number | null;
  reviewer_actor_id: string;
  decision: EvidenceReviewDecision;
  reason: string;
  decided_at: string;
}

export interface ResolutionGateEvaluation {
  allowed: boolean;
  blocking_reason_code: string | null;
  message: string;
  requires_human_review: boolean;
  approval_invalidated_by_new_evidence: boolean;
  active_verification_id: string | null;
  active_evidence_versions: {
    before_version?: number | null;
    after_version?: number | null;
    [key: string]: number | null | undefined;
  };
  latest_review_decision?: EvidenceReviewDecision | null;
  latest_review_reason?: string | null;
  latest_review_actor_id?: string | null;
  latest_review_decided_at?: string | null;
}

export interface AdditionalEvidenceResponse {
  grievance_id: string;
  public_reference: string;
  status: string;
  requested_items: string[];
  reason: string;
  closes_grievance: boolean;
  requested_at: string;
}

export interface ClientEvidenceValidationResult {
  valid: boolean;
  errorCode?: 'UNSUPPORTED_TYPE' | 'FILE_TOO_LARGE' | 'EMPTY_FILE';
}
