import type { SupportedLanguage } from './grievance';

export type PromiseStoredStatus = 'PENDING' | 'FULFILLED' | 'CANCELLED';

export type PromiseDisplayStatus =
  | 'PENDING'
  | 'APPROACHING_DEADLINE'
  | 'OVERDUE'
  | 'FULFILLED'
  | 'CANCELLED';

export type PromiseSourceMethod = 'GEMINI_EXTRACTED' | 'DETERMINISTIC_FALLBACK' | 'MANUAL';

export type CandidateKind = 'ACTIONABLE' | 'VAGUE';

export interface PromiseSecurityWarning {
  source: string;
  reason_codes: string[];
  action_taken: string;
  summary: string;
  matched_count: number;
  preserved_genuine_content: boolean;
  trust_boundary_note: string;
}

export interface ExtractPromisesPayload {
  response_text: string;
  language_hint?: SupportedLanguage;
  reference_timestamp?: string;
}

export interface ExtractedPromiseCandidate {
  temp_id: string;
  kind: CandidateKind;
  action_text: string;
  source_quote: string;
  deadline_phrase?: string | null;
  proposed_due_at?: string | null;
  proposed_due_at_ist?: string | null;
  deadline_interpretation?: string | null;
  responsible_authority: string;
  department_id?: string | null;
  assigned_staff_id?: string | null;
  needs_clarification: boolean;
  clarification_prompt?: string | null;
  validation_flags: string[];
}

export interface RejectedCandidateSummary {
  reason_code: string;
  summary: string;
}

export interface ExtractPromisesResponse {
  grievance_id: string;
  public_reference: string;
  extraction_source: 'GEMINI_EXTRACTED' | 'DETERMINISTIC_FALLBACK';
  ai_available: boolean;
  fallback_reason?: string | null;
  privacy_mode_local_only: boolean;
  reference_timestamp: string;
  timezone_used: string;
  candidates: ExtractedPromiseCandidate[];
  rejected_count: number;
  rejected_items: RejectedCandidateSummary[];
  security_warnings: PromiseSecurityWarning[];
  advisory_notice: string;
}

export interface ConfirmPromiseItem {
  action_text: string;
  source_quote: string;
  deadline_phrase?: string | null;
  due_at: string;
  responsible_authority?: string | null;
  assigned_staff_id?: string | null;
  source_method: PromiseSourceMethod;
  source_status_history_id?: string | null;
}

export interface ConfirmPromisesPayload {
  items: ConfirmPromiseItem[];
  reference_timestamp?: string;
  extraction_batch_id?: string;
  officer_confirmed: boolean;
}

export interface RevisePromiseDeadlinePayload {
  new_due_at: string;
  reason: string;
  expected_version?: number;
}

export interface FulfillPromisePayload {
  completion_note: string;
  evidence_reference?: string | null;
  expected_version?: number;
}

export interface CancelPromisePayload {
  reason: string;
  expected_version?: number;
}

export interface PromiseEvent {
  event_id: string;
  promise_id: string;
  grievance_id: string;
  event_type: string;
  previous_status?: string | null;
  new_status: string;
  previous_due_at?: string | null;
  new_due_at?: string | null;
  reason: string;
  evidence_reference?: string | null;
  evidence_verified: boolean;
  actor_type: string;
  actor_id: string;
  created_at: string;
}

export interface PromiseIntelligenceIndicators {
  overdue_within_grievance_sla: boolean;
  original_deadline_missed: boolean;
  original_missed_despite_revision: boolean;
  repeated_revisions: boolean;
  repeated_revision_threshold: number;
  hours_remaining?: number | null;
  grievance_due_at?: string | null;
  grievance_original_due_at?: string | null;
  grievance_status: string;
  grievance_within_sla: boolean;
  explanation: string[];
}

export interface CivicPromise {
  promise_id: string;
  grievance_id: string;
  public_reference: string;
  department_id?: string | null;
  department_name: string;
  action_text: string;
  source_quote: string;
  deadline_phrase?: string | null;
  responsible_authority: string;
  assigned_staff_id?: string | null;
  status: PromiseStoredStatus;
  display_status: PromiseDisplayStatus;
  original_due_at: string;
  due_at: string;
  revision_count: number;
  source_method: string;
  reference_timestamp?: string | null;
  confirmed_by: string;
  confirmed_at: string;
  fulfilled_at?: string | null;
  fulfilled_by?: string | null;
  completion_note?: string | null;
  evidence_reference?: string | null;
  evidence_reference_note?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  first_overdue_at?: string | null;
  policy_version_number: number;
  version: number;
  created_at: string;
  updated_at: string;
  indicators: PromiseIntelligenceIndicators;
  events: PromiseEvent[];
}

export interface GrievancePromisesListResponse {
  grievance_id: string;
  public_reference: string;
  grievance_status: string;
  grievance_due_at?: string | null;
  grievance_original_due_at?: string | null;
  grievance_within_sla: boolean;
  total_confirmed: number;
  promises: CivicPromise[];
}

export interface PromiseMetricDefinitions {
  fulfilment_rate_formula: string;
  original_deadline_compliance_formula: string;
  current_deadline_compliance_formula: string;
  repeated_revision_threshold: number;
  approaching_window_hours: number;
}

export interface PromiseStatsSummary {
  total_confirmed: number;
  pending_count: number;
  approaching_count: number;
  overdue_count: number;
  fulfilled_count: number;
  revised_count: number;
  repeated_revision_count: number;
  cancelled_count: number;
  original_deadline_missed_count: number;
  original_missed_despite_revision_count: number;
  overdue_within_grievance_sla_count: number;
  fulfilment_rate_pct?: number | null;
  original_deadline_compliance_pct?: number | null;
  current_deadline_compliance_pct?: number | null;
  fulfilment_denominator: number;
  original_compliance_denominator: number;
  current_compliance_denominator: number;
}

export interface DepartmentPromiseBreakdown {
  department_id: string;
  department_name: string;
  stats: PromiseStatsSummary;
}

export interface PromiseMonitoringResponse {
  scope: 'department' | 'district';
  department_id?: string | null;
  generated_at: string;
  stats: PromiseStatsSummary;
  definitions: PromiseMetricDefinitions;
  department_breakdown: DepartmentPromiseBreakdown[];
  attention_queue: CivicPromise[];
  has_more_queue: boolean;
}

export interface PromiseSweepSummary {
  scanned_count: number;
  approaching_alerts_created: number;
  overdue_alerts_created: number;
  skipped_already_alerted: number;
  errors_count: number;
  delivery_mode: 'SIMULATED_ONLY';
  completed_at: string;
}
