/**
 * TypeScript contracts mirroring backend Phase 2A/2B schemas exactly:
 * - backend/app/schemas/analytics_models.py
 * - backend/app/api/analytics_routes.py
 *
 * Nullable counts (`number | null`) represent privacy-suppressed or unavailable
 * metrics and MUST NEVER be coerced to 0.
 */

export type AnalyticsDataset = 'live' | 'synthetic_history';
export type AnalyticsDataOrigin = 'LIVE' | 'SYNTHETIC_DEMO';
export type AnalyticsExportSection =
  | 'summary'
  | 'departments'
  | 'statuses'
  | 'talukas'
  | 'localities'
  | 'categories'
  | 'monthly_trends'
  | 'sla_performance';

export type StatusGroup = 'pending' | 'resolved' | 'other';

export interface AnalyticsFilterValues {
  dataset: AnalyticsDataset;
  date_from: string; // YYYY-MM-DD or ''
  date_to: string; // YYYY-MM-DD or ''
  department_id: string;
  category_id: string;
  taluka: string;
  locality: string;
  status: string;
}

export const EMPTY_ANALYTICS_FILTERS: AnalyticsFilterValues = {
  dataset: 'live',
  date_from: '',
  date_to: '',
  department_id: '',
  category_id: '',
  taluka: '',
  locality: '',
  status: '',
};

export interface AnalyticsAppliedFilters {
  dataset: AnalyticsDataset;
  date_from: string | null;
  date_to: string | null;
  department_id: string | null;
  enforced_department_id: string | null;
  category_id: string | null;
  taluka: string | null;
  locality: string | null;
  status: string | null;
  timezone: string;
}

export interface StatusCount {
  status: string;
  status_group: StatusGroup;
  count: number | null;
  display_count: string;
  share_pct: number | null;
  suppressed: boolean;
}

export interface StatusSummary {
  total_count: number | null;
  display_total_count: string;
  pending_count: number | null;
  pending_pct: number | null;
  resolved_count: number | null;
  resolved_pct: number | null;
  other_count: number | null;
  other_pct: number | null;
  exact_statuses: StatusCount[];
  grouping_note: string;
  suppressed: boolean;
}

export interface DepartmentStat {
  department_id: string;
  department_name: string;
  total_count: number | null;
  display_total_count: string;
  pending_count: number | null;
  resolved_count: number | null;
  other_count: number | null;
  share_pct: number | null;
  status_breakdown: Record<string, number | null>;
  confirmed_overdue_open_count: number | null;
  confirmed_overdue_resolved_count: number | null;
  predicted_at_risk_open_count: number | null;
  human_review_count: number | null;
  suppressed: boolean;
}

export interface LocationDistributionItem {
  taluka: string;
  locality: string | null;
  count: number | null;
  display_count: string;
  pending_count: number | null;
  resolved_count: number | null;
  other_count: number | null;
  share_pct: number | null;
  suppressed: boolean;
  is_complementary_suppression: boolean;
  is_protected_location: boolean;
  suppression_reason: string | null;
}

export interface CategoryStat {
  rank: number;
  category_id: string;
  category: string;
  subcategory: string;
  department_id: string | null;
  count: number | null;
  display_count: string;
  pending_count: number | null;
  resolved_count: number | null;
  other_count: number | null;
  share_pct: number | null;
  suppressed: boolean;
}

export interface MonthlyTrendPoint {
  month: string; // YYYY-MM
  submissions: number | null;
  resolutions: number | null;
  net_change: number | null;
  suppressed: boolean;
}

export interface SlaPerformanceSummary {
  sla_evaluation_basis: 'live_due_at_and_predictions' | 'historical_resolution_duration_vs_sla_days';
  confirmed_overdue_open_count: number | null;
  confirmed_overdue_resolved_count: number | null;
  resolved_within_sla_count: number | null;
  resolved_missing_sla_baseline_count: number | null;
  open_within_deadline_count: number | null;
  open_missing_due_at_count: number | null;
  predicted_at_risk_available: boolean;
  predicted_at_risk_open_non_overdue_count: number | null;
  predicted_high_risk_open_including_overdue_count: number | null;
  open_without_prediction_count: number | null;
  risk_band_counts_open_non_overdue: Record<string, number> | null;
  model_versions: string[];
  has_fallback_predictions: boolean;
  is_synthetic_model: boolean | null;
  suppressed: boolean;
  disclaimer: string;
}

export interface PrivacyMetadata {
  min_group_size: number;
  suppression_applied: boolean;
  complementary_suppression_applied: boolean;
  narrow_query_suppressed: boolean;
  has_masked_identity_records: boolean;
  masked_identity_display_count: string;
  suppressed_taluka_groups_count: number;
  suppressed_locality_groups_count: number;
  small_group_risk_detected: boolean;
  excluded_fields: string[];
  notices: string[];
}

export interface DepartmentOption {
  department_id: string;
  department_name: string;
}

export interface CategoryOption {
  category_id: string;
  category: string;
  subcategory: string;
  department_id: string;
}

export interface AnalyticsFilterOptions {
  departments: DepartmentOption[];
  categories: CategoryOption[];
  talukas: string[];
  localities: string[];
  statuses: string[];
}

export interface AnalyticsSummary {
  data_source: AnalyticsDataOrigin;
  is_synthetic_data: boolean;
  timezone: string;
  date_filter_semantics: string;
  as_of: string;
  as_of_local: string;
  applied_filters: AnalyticsAppliedFilters;
  status_summary: StatusSummary;
  department_stats: DepartmentStat[];
  taluka_distribution: LocationDistributionItem[];
  locality_distribution: LocationDistributionItem[];
  category_distribution: CategoryStat[];
  monthly_trends: MonthlyTrendPoint[];
  sla_performance: SlaPerformanceSummary;
  privacy: PrivacyMetadata;
  filter_options: AnalyticsFilterOptions;
  warnings: string[];
}

export type AnalyticsExportCell = string | number | boolean | null;

export interface AnalyticsExportTable {
  section: AnalyticsExportSection;
  title: string;
  data_source: AnalyticsDataOrigin;
  timezone: string;
  generated_at: string;
  columns: string[];
  rows: Array<Record<string, AnalyticsExportCell>>;
  metadata_notes: string[];
}

export interface AnalyticsExportBundle {
  data_source: AnalyticsDataOrigin;
  is_synthetic_data: boolean;
  timezone: string;
  date_filter_semantics: string;
  applied_filters: AnalyticsAppliedFilters;
  privacy: PrivacyMetadata;
  tables: Record<AnalyticsExportSection, AnalyticsExportTable>;
}

export type AnalyticsErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'unavailable'
  | 'validation'
  | 'server'
  | 'unknown';

export type AnalyticsErrorState = {
  kind: AnalyticsErrorKind;
  status: number | null;
  message: string;
};

/** Optional dev-preview-only overrides so static fixtures never impersonate live DB results. */
export interface AnalyticsPreviewModeConfig {
  liveFormatBadgeLabel: string;
  syntheticFormatBadgeLabel: string;
  totalKpiSubLabel: string;
  exportOriginLabel: 'PREVIEW_STATIC_LIVE_FORMAT' | 'PREVIEW_STATIC_SYNTHETIC_DEMO';
  exportFilenameTag: 'preview-static-live-format' | 'preview-static-synthetic-demo';
  fixtureCoveragePeriod: string;
  filterStaticNote: string;
}
