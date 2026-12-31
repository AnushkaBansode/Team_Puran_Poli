/**
 * TypeScript contracts mirroring the implemented Phase 3 backend API schemas:
 *   - backend/app/schemas/civic_alert_models.py
 *   - backend/app/schemas/civic_alert_api_models.py
 *
 * Phase 4 defines the typed data-provider boundary only; live authenticated
 * API wiring will be completed in Phase 5.
 */

export type AlertPublicProgressStatus =
  | 'INVESTIGATING'
  | 'WORK_IN_PROGRESS'
  | 'RESOLVED'
  | 'WITHDRAWN'
  | 'EXPIRED';

export type AlertLifecycleStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'PUBLISHED'
  | 'RESOLVED'
  | 'WITHDRAWN'
  | 'EXPIRED';

export type AdvisoryGenerationSource =
  | 'DETERMINISTIC'
  | 'DETERMINISTIC_FALLBACK'
  | 'GEMINI_STRUCTURED';

export type EligibilityBasis =
  | 'SHARED_CIVIC_INFRASTRUCTURE'
  | 'CORROBORATED_MULTI_CITIZEN_INCIDENT';

export interface PublicCivicAlert {
  alert_id: string;
  incident_id: string | null;
  public_title: string;
  public_summary: string;
  broad_location_taluka: string;
  broad_location_locality: string;
  category_id: string;
  category_label: string;
  department_id: string;
  department_name: string;
  public_progress_status: AlertPublicProgressStatus;
  is_resolved: boolean;
  physical_repair_verified: boolean;
  affected_citizen_count: number;
  citizen_already_affected: boolean;
  published_at: string | null;
  updated_at: string;
  resolved_at: string | null;
  expires_at: string | null;
  can_still_file_individual_grievance: true;
}

export interface PublicAlertListResponse {
  items: PublicCivicAlert[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  subscription_required: boolean;
  advisory_notice: string;
}

export interface PublicProgressUpdate {
  update_id: string;
  public_progress_status: AlertPublicProgressStatus;
  public_message: string;
  physical_repair_verified: boolean;
  created_at: string;
}

export interface PublicIncidentProgress {
  alert_id: string;
  incident_id: string | null;
  public_title: string;
  public_summary: string;
  broad_location_taluka: string;
  broad_location_locality: string;
  category_id: string;
  category_label: string;
  department_id: string;
  department_name: string;
  public_progress_status: AlertPublicProgressStatus;
  physical_repair_verified: boolean;
  resolution_public_note: string | null;
  affected_citizen_count: number;
  citizen_already_affected: boolean;
  verified_updates: PublicProgressUpdate[];
  published_at: string | null;
  updated_at: string;
  resolved_at: string | null;
  expires_at: string | null;
  can_still_file_individual_grievance: true;
}

export interface AffectedCitizenRegistrationResult {
  alert_id: string;
  incident_id: string | null;
  registered: boolean;
  already_registered: boolean;
  affected_citizen_count: number;
  grievance_created: false;
  sla_modified: false;
  message: string;
}

export interface LocalitySubscription {
  subscription_id: string;
  broad_location_taluka: string;
  broad_location_locality: string;
  normalized_taluka: string;
  normalized_locality: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CivicAlertDataError {
  status?: number;
  message: string;
  isAuthError?: boolean;
  isExpiredOrWithdrawn?: boolean;
}

export interface CivicAlertDataProvider {
  listAlerts: (params?: {
    limit?: number;
    offset?: number;
    signal?: AbortSignal;
  }) => Promise<PublicAlertListResponse>;
  getAlertDetail?: (alertId: string, signal?: AbortSignal) => Promise<PublicCivicAlert>;
  registerAffected: (
    alertId: string,
    signal?: AbortSignal
  ) => Promise<AffectedCitizenRegistrationResult>;
  getProgress: (alertId: string, signal?: AbortSignal) => Promise<PublicIncidentProgress>;
  listSubscriptions?: (signal?: AbortSignal) => Promise<LocalitySubscription[]>;
  subscribeLocality?: (payload: {
    taluka: string;
    locality: string;
  }) => Promise<LocalitySubscription>;
  unsubscribeLocality?: (subscriptionId: string) => Promise<void>;
}

export interface CivicIncidentEligibilityResult {
  incident_id: string;
  eligible: boolean;
  reason_code: string;
  reason_summary: string;
  eligibility_basis: EligibilityBasis | null;
  category_id: string | null;
  category_label: string | null;
  department_id: string | null;
  department_name: string | null;
  broad_location_taluka: string | null;
  broad_location_locality: string | null;
  normalized_taluka: string | null;
  normalized_locality: string | null;
  linked_grievance_count: number;
  distinct_citizen_session_count: number;
  unresolved_grievance_count: number;
  has_existing_alert: boolean;
  existing_alert_id: string | null;
}

export interface CivicAlertStaffOut {
  alert_id: string;
  incident_id: string | null;
  category_id: string;
  category_label: string;
  department_id: string;
  department_name: string;
  broad_location_taluka: string;
  broad_location_locality: string;
  normalized_taluka: string;
  normalized_locality: string;
  public_title: string;
  public_summary: string;
  generation_source: AdvisoryGenerationSource;
  lifecycle_status: AlertLifecycleStatus;
  public_progress_status: AlertPublicProgressStatus;
  physical_repair_verified: boolean;
  proposed_by_actor_id: string;
  approved_by_actor_id: string | null;
  approved_at: string | null;
  published_at: string | null;
  resolved_at: string | null;
  withdrawn_at: string | null;
  withdrawal_reason: string | null;
  expires_at: string | null;
  resolution_public_note: string | null;
  affected_citizen_count: number;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface EligibleIncidentListResponse {
  items: CivicIncidentEligibilityResult[];
  total: number;
}

export interface StaffAlertListResponse {
  items: CivicAlertStaffOut[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  department_scope: string | null;
}

export interface DraftAlertResponse {
  alert: CivicAlertStaffOut;
  created: boolean;
}

export interface DraftCivicAlertPayload {
  incident_id: string;
  public_title?: string | null;
  public_summary?: string | null;
  submit_for_approval?: boolean;
  expires_at?: string | null;
  use_ai_draft?: boolean;
}

export interface ApproveCivicAlertPayload {
  public_title?: string | null;
  public_summary?: string | null;
  expires_at?: string | null;
}

export interface UpdateCivicAlertProgressPayload {
  public_progress_status: 'INVESTIGATING' | 'WORK_IN_PROGRESS' | 'RESOLVED';
  public_message: string;
  physical_repair_verified?: boolean;
}

export interface WithdrawCivicAlertPayload {
  reason: string;
}

export const CIVIC_ALERT_API_PATHS = {
  list: '/api/civic-alerts',
  detail: (alertId: string) => `/api/civic-alerts/${encodeURIComponent(alertId)}`,
  affected: (alertId: string) => `/api/civic-alerts/${encodeURIComponent(alertId)}/affected`,
  progress: (alertId: string) => `/api/civic-alerts/${encodeURIComponent(alertId)}/progress`,
  subscriptions: '/api/civic-alerts/subscriptions',
  subscription: (subscriptionId: string) =>
    `/api/civic-alerts/subscriptions/${encodeURIComponent(subscriptionId)}`,
  staffEligibleIncidents: '/api/civic-alerts/staff/eligible-incidents',
  staffDrafts: '/api/civic-alerts/staff/drafts',
  staffAlerts: '/api/civic-alerts/staff/alerts',
  staffSubmit: (alertId: string) =>
    `/api/civic-alerts/staff/alerts/${encodeURIComponent(alertId)}/submit`,
  staffApprove: (alertId: string) =>
    `/api/civic-alerts/staff/alerts/${encodeURIComponent(alertId)}/approve`,
  staffProgress: (alertId: string) =>
    `/api/civic-alerts/staff/alerts/${encodeURIComponent(alertId)}/progress`,
  staffWithdraw: (alertId: string) =>
    `/api/civic-alerts/staff/alerts/${encodeURIComponent(alertId)}/withdraw`,
} as const;
