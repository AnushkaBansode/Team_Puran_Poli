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

export const CIVIC_ALERT_API_PATHS = {
  list: '/api/civic-alerts',
  detail: (alertId: string) => `/api/civic-alerts/${encodeURIComponent(alertId)}`,
  affected: (alertId: string) => `/api/civic-alerts/${encodeURIComponent(alertId)}/affected`,
  progress: (alertId: string) => `/api/civic-alerts/${encodeURIComponent(alertId)}/progress`,
  subscriptions: '/api/civic-alerts/subscriptions',
  subscription: (subscriptionId: string) =>
    `/api/civic-alerts/subscriptions/${encodeURIComponent(subscriptionId)}`,
} as const;
