/**
 * TypeScript contracts mirroring the implemented Extension 6 Phase 2 & Phase 3
 * backend Pydantic schemas verbatim:
 *   - backend/app/schemas/recurrence_models.py
 *   - backend/app/schemas/recurrence_api_models.py
 *
 * No live API calls are performed in Phase 4. Phase 5 will connect these exact
 * contracts to the centralized API client.
 */

export type RecurrenceStatus =
  | 'RECURRING_AFTER_REPAIR'
  | 'DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION'
  | 'SINGLE_INCIDENT_CLUSTER'
  | 'REOPENED_SINGLE_INCIDENT'
  | 'UNCERTAIN_BOUNDARY'
  | 'INSUFFICIENT_EVIDENCE';

export type EvidenceQuality = 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT';

export type RecurrenceStrengthIndicator = 'NONE' | 'LOW' | 'MODERATE' | 'HIGH';

export type IncidentLinkSource =
  | 'persisted_incident'
  | 'persisted_case_link'
  | 'conservative_heuristic_grouped'
  | 'single_record';

export type DateGranularity = 'timestamp' | 'date_only';

export type DataSourceKind = 'live' | 'historical';

export type AnalysisStatus = 'AI_GENERATED' | 'DEGRADED_FALLBACK';

export type AnalysisSource = 'GEMINI_STRUCTURED' | 'DETERMINISTIC_FALLBACK';

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
}

export interface StatusHistoryEvidence {
  from_status: string | null;
  to_status: string;
  actor_type: string;
  created_at: string;
  note_excerpt: string;
}

export interface SupportingCaseReference {
  source_kind: DataSourceKind;
  grievance_id: string;
  public_reference: string;
  incident_id: string | null;
  category_id: string | null;
  category_label: string;
  department_id: string | null;
  taluka: string;
  locality: string;
  coordinates: GeoCoordinates | null;
  submitted_at: string;
  resolved_at: string | null;
  date_granularity: DateGranularity;
  status: string;
  resolution_recorded: boolean;
  resolution_excerpt: string | null;
  citizen_feedback: string | null;
  summary_excerpt: string;
  data_origin: string;
  reopened_count: number;
  invalid_chronology: boolean;
  status_history: StatusHistoryEvidence[];
}

export interface IncidentEpisode {
  episode_number: number;
  episode_id: string;
  persisted_incident_id: string | null;
  link_source: IncidentLinkSource;
  first_submitted_at: string;
  latest_submitted_at: string;
  latest_resolved_at: string | null;
  resolution_recorded: boolean;
  physical_repair_verified: boolean;
  has_reopened_grievance: boolean;
  reopened_count: number;
  grievance_count: number;
  duplicate_report_count: number;
  has_date_only_records: boolean;
  is_post_resolution_recurrence: boolean;
  is_uncertain_boundary: boolean;
  prior_resolved_incident_ref: string | null;
  days_since_prior_resolution: number | null;
  negative_feedback_count: number;
  uncertainty_flags: string[];
  grievances: SupportingCaseReference[];
}

export interface CrossCategoryAssociation {
  related_category_id: string;
  related_category_label: string;
  related_department_id: string | null;
  relationship_label: string;
  rationale: string;
  relationship_status: 'POSSIBLE_ASSOCIATION_UNCONFIRMED';
  causality_confirmed: false;
  requires_officer_review: true;
  supporting_grievance_refs: string[];
  matching_episode_count: number;
  min_temporal_gap_days: number;
  uncertainty_note: string;
}

export interface HotspotEvidenceSummary {
  evidence_quality: EvidenceQuality;
  observed_facts: string[];
  inferred_relationships: string[];
  uncertainty_flags: string[];
  uncertainty_explanations: string[];
  missing_evidence: string[];
  physical_repair_independently_verified: boolean;
  contains_synthetic_data: boolean;
  requires_authorized_human_review: boolean;
}

export interface RecurringHotspotResult {
  hotspot_id: string;
  normalized_taluka: string;
  normalized_locality: string;
  display_taluka: string;
  display_locality: string;
  coordinates: GeoCoordinates | null;
  primary_category_id: string;
  primary_category_label: string;
  related_categories: string[];
  departments_involved: string[];
  total_grievance_count: number;
  distinct_incident_count: number;
  same_incident_duplicate_count: number;
  previous_resolution_count: number;
  post_resolution_recurrence_count: number;
  reopened_grievance_count: number;
  negative_feedback_count: number;
  median_return_days: number | null;
  first_incident_date: string;
  most_recent_incident_date: string;
  recurrence_status: RecurrenceStatus;
  is_recurring_hotspot: boolean;
  recurrence_strength_indicator: RecurrenceStrengthIndicator;
  indicator_basis: string;
  explanation: string;
  data_origins: string[];
  supporting_grievance_refs: string[];
  supporting_incident_refs: string[];
  chronological_incidents: IncidentEpisode[];
  cross_category_associations: CrossCategoryAssociation[];
  evidence: HotspotEvidenceSummary;
}

export interface ExcludedRecordsSummary {
  excluded_sensitive_or_masked: number;
  excluded_missing_location: number;
  excluded_missing_category: number;
  excluded_outside_lookback_window: number;
  excluded_draft_status: number;
  excluded_invalid_chronology_timestamps: number;
}

export interface HotspotSummaryOut {
  hotspot_id: string;
  display_taluka: string;
  display_locality: string;
  normalized_taluka: string;
  normalized_locality: string;
  coordinates: GeoCoordinates | null;
  primary_category_id: string;
  primary_category_label: string;
  related_categories: string[];
  departments_involved: string[];
  total_grievance_count: number;
  distinct_incident_count: number;
  same_incident_duplicate_count: number;
  previous_resolution_count: number;
  post_resolution_recurrence_count: number;
  reopened_grievance_count: number;
  negative_feedback_count: number;
  median_return_days: number | null;
  first_incident_date: string;
  most_recent_incident_date: string;
  recurrence_status: RecurrenceStatus;
  is_recurring_hotspot: boolean;
  recurrence_strength_indicator: RecurrenceStrengthIndicator;
  evidence_quality: EvidenceQuality;
  explanation: string;
  data_origins: string[];
  supporting_grievance_refs: string[];
  supporting_incident_refs: string[];
  uncertainty_flags: string[];
  has_cross_category_associations: boolean;
  requires_authorized_human_review: true;
}

export interface HotspotListResponse {
  as_of: string;
  lookback_days: number | null;
  department_scope: string | null;
  total_records_evaluated: number;
  live_records_evaluated: number;
  historical_records_evaluated: number;
  excluded_summary: ExcludedRecordsSummary;
  total_matching: number;
  recurring_count: number;
  single_incident_cluster_count: number;
  limit: number;
  offset: number;
  has_more: boolean;
  items: HotspotSummaryOut[];
  parameters_used: Record<string, unknown>;
  advisory_notice: string;
}

export interface HotspotDetailResponse {
  as_of: string;
  department_scope: string | null;
  hotspot: RecurringHotspotResult;
  advisory_only: true;
  requires_authorized_officer_review: true;
  automated_actions_taken: false;
}

export interface HotspotAnalysisRequest {
  lookback_days?: number | null;
  min_distinct_incidents?: number;
  include_historical?: boolean;
  include_live?: boolean;
  force_refresh?: boolean;
}

export interface RootCauseHypothesisOut {
  hypothesis: string;
  supporting_grievance_refs: string[];
  uncertainty_note: string;
  confirmed_fact: false;
  requires_authorized_officer_review: true;
}

export interface HotspotRootCauseAnalysisOut {
  hotspot_id: string;
  analysis_status: AnalysisStatus;
  analysis_source: AnalysisSource;
  ai_available: boolean;
  degraded_reason: string | null;
  cache_hit: boolean;
  model_name: string | null;
  analyzed_at: string;
  observed_recurring_pattern: string;
  possible_root_causes: RootCauseHypothesisOut[];
  recommended_preventive_inspection: string;
  relevant_department_ids: string[];
  uncertainty_explanation: string;
  verification_items: string[];
  all_supporting_grievance_refs: string[];
  rejected_fabricated_refs: string[];
  advisory_only: true;
  requires_authorized_officer_review: true;
  automated_actions_taken: false;
  hotspot: RecurringHotspotResult;
}

export interface HotspotFilterValues {
  localityQuery: string;
  categoryId: string;
  departmentId: string;
  lookbackDays: string; // e.g. '365', '730', '1095', 'all'
  status: '' | RecurrenceStatus;
  includeNonRecurring: boolean;
}

export type RecurrenceAnalysisState = 'idle' | 'loading' | 'success' | 'degraded' | 'error';

export const RECURRENCE_API_PATHS = {
  list: '/api/recurrence/hotspots',
  detail: (hotspotId: string) => `/api/recurrence/hotspots/${encodeURIComponent(hotspotId)}`,
  analyze: (hotspotId: string) => `/api/recurrence/hotspots/${encodeURIComponent(hotspotId)}/analyze`,
} as const;
