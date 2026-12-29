import { useMemo } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Eye,
  GitBranch,
  Layers,
  RefreshCw,
  Repeat,
  Shield,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type {
  HotspotFilterValues,
  HotspotListResponse,
  HotspotRootCauseAnalysisOut,
  RecurrenceAnalysisState,
  RecurrenceStatus,
  RecurringHotspotResult,
} from '../../types/recurrence';
import {
  Breadcrumbs,
  EmptyState,
  ErrorState,
  FilterDropdown,
  KPIStatCard,
  LoadingSkeleton,
  SearchInput,
  UnavailableBanner,
} from '../ui';
import {
  EvidenceQualityBadge,
  RecurrenceStatusBadge,
  StrengthIndicatorBadge,
} from './RecurrenceBadges';
import { RECURRENCE_COPY } from './recurrenceCopy';
import { RecurrenceTimelinePanel } from './RecurrenceTimelinePanel';
import { RootCauseAnalysisPanel } from './RootCauseAnalysisPanel';

export interface RecurringHotspotsViewProps {
  portal: 'admin' | 'department';
  listData: HotspotListResponse | null;
  selectedHotspot: RecurringHotspotResult | null;
  detailLoading?: boolean;
  detailError?: string | null;
  analysis: HotspotRootCauseAnalysisOut | null;
  analysisState: RecurrenceAnalysisState;
  analysisError?: string | null;
  filters: HotspotFilterValues;
  onFilterChange: (next: HotspotFilterValues) => void;
  onSelectHotspot: (hotspotId: string) => void;
  onClearSelection: () => void;
  onAnalyze?: (hotspotId: string) => void;
  onRefresh?: () => void;
  onRetry?: () => void;
  onSignIn?: () => void;
  isLoading?: boolean;
  error?: string | null;
  isAuthError?: boolean;
  isUnauthorized?: boolean;
  isDepartmentLocked?: boolean;
  lockedDepartmentId?: string | null;
  departmentOptions?: Array<{ value: string; label: string }>;
  categoryOptions?: Array<{ value: string; label: string }>;
  isDevPreview?: boolean;
  integrationPending?: boolean;
  baseRoute?: string;
}

const ALL_STATUSES: RecurrenceStatus[] = [
  'RECURRING_AFTER_REPAIR',
  'DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION',
  'SINGLE_INCIDENT_CLUSTER',
  'REOPENED_SINGLE_INCIDENT',
  'UNCERTAIN_BOUNDARY',
  'INSUFFICIENT_EVIDENCE',
];

function formatShortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export function RecurringHotspotsView({
  portal,
  listData,
  selectedHotspot,
  detailLoading = false,
  detailError = null,
  analysis,
  analysisState,
  analysisError = null,
  filters,
  onFilterChange,
  onSelectHotspot,
  onClearSelection,
  onAnalyze,
  onRefresh,
  onRetry,
  onSignIn,
  isLoading = false,
  error = null,
  isAuthError = false,
  isUnauthorized = false,
  isDepartmentLocked = false,
  lockedDepartmentId = null,
  departmentOptions = [],
  categoryOptions = [],
  isDevPreview = false,
  integrationPending = false,
  baseRoute,
}: RecurringHotspotsViewProps) {
  const { language, t } = useLanguage();
  const copy = RECURRENCE_COPY[language] ?? RECURRENCE_COPY.en;

  const breadcrumbHomeLabel =
    portal === 'admin' ? t.portals.admin.name : t.portals.department.name;
  const breadcrumbHomeTo =
    baseRoute ?? (portal === 'admin' ? '/admin/dashboard' : '/department/dashboard');

  const visibleItems = useMemo(() => {
    const raw = listData?.items ?? [];
    return raw.filter((item) => {
      if (!filters.includeNonRecurring && !item.is_recurring_hotspot && !filters.status) {
        return false;
      }
      if (filters.status && item.recurrence_status !== filters.status) {
        return false;
      }
      if (filters.categoryId && item.primary_category_id !== filters.categoryId) {
        return false;
      }
      if (
        !isDepartmentLocked &&
        filters.departmentId &&
        !item.departments_involved.includes(filters.departmentId)
      ) {
        return false;
      }
      if (filters.localityQuery.trim()) {
        const q = filters.localityQuery.trim().toLowerCase();
        const hit =
          item.display_locality.toLowerCase().includes(q) ||
          item.display_taluka.toLowerCase().includes(q) ||
          item.primary_category_label.toLowerCase().includes(q) ||
          item.hotspot_id.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [filters, isDepartmentLocked, listData]);

  // Derived strictly from actual Phase 3 response fields (no invented metrics!)
  // When paginated (has_more=true), page-derived KPIs explicitly indicate current page scope.
  const kpiStats = useMemo(() => {
    const recurringCount = listData?.recurring_count ?? 0;
    const distinctIncidents = visibleItems.reduce(
      (sum, item) => sum + (item.distinct_incident_count ?? 0),
      0
    );
    const priorResolutions = visibleItems.reduce(
      (sum, item) => sum + (item.previous_resolution_count ?? 0),
      0
    );
    const relatedPatterns = visibleItems.filter(
      (item) => Boolean(item.has_cross_category_associations)
    ).length;
    const isPartialPage = Boolean(listData?.has_more);
    return { recurringCount, distinctIncidents, priorResolutions, relatedPatterns, isPartialPage };
  }, [listData, visibleItems]);

  const effectiveCategories = useMemo(() => {
    if (categoryOptions.length > 0) return categoryOptions;
    const map = new Map<string, string>();
    (listData?.items ?? []).forEach((i) => {
      map.set(i.primary_category_id, `${i.primary_category_id} — ${i.primary_category_label}`);
    });
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [categoryOptions, listData]);

  const effectiveDepartments = useMemo(() => {
    if (departmentOptions.length > 0) return departmentOptions;
    const set = new Set<string>();
    (listData?.items ?? []).forEach((i) => i.departments_involved.forEach((d) => set.add(d)));
    return Array.from(set)
      .sort()
      .map((d) => ({ value: d, label: d }));
  }, [departmentOptions, listData]);

  const resetFilters = () =>
    onFilterChange({
      localityQuery: '',
      categoryId: '',
      departmentId: isDepartmentLocked ? lockedDepartmentId ?? '' : '',
      lookbackDays: '1095',
      status: '',
      includeNonRecurring: false,
    });

  if (isUnauthorized) {
    return (
      <div className="space-y-4">
        <Breadcrumbs items={[{ label: breadcrumbHomeLabel, to: breadcrumbHomeTo }, { label: copy.navLabel }]} />
        <ErrorState
          isAuthError
          message={copy.unauthorizedDesc}
          onSignIn={onSignIn}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: breadcrumbHomeLabel, to: breadcrumbHomeTo },
          { label: copy.navLabel },
        ]}
      />

      {/* Page Header */}
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 space-y-3 dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0F766E] dark:border-teal-700/60 dark:bg-teal-950/50 dark:text-teal-200">
                <Shield className="h-3 w-3 shrink-0" aria-hidden="true" />
                {isDepartmentLocked && lockedDepartmentId
                  ? `${copy.scopeDepartmentPrefix}: ${lockedDepartmentId}`
                  : copy.scopeDistrict}
              </span>
              {isDevPreview && (
                <span className="rounded-full border border-amber-400 bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-950 dark:bg-amber-500/20 dark:text-amber-100">
                  {copy.previewBadge}
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold text-[#0F172A] sm:text-2xl dark:text-white">
              {copy.pageTitle}
            </h1>
            <p className="text-xs text-slate-600 sm:text-sm dark:text-slate-300">
              {portal === 'admin' ? copy.adminSubtitle : copy.departmentSubtitle}
            </p>
          </div>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:border-teal-600 hover:bg-teal-50/60 disabled:opacity-55 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </header>

      {/* Honest Preview / Integration / Advisory Notices */}
      {isDevPreview && (
        <UnavailableBanner title={copy.previewBadge} detail={copy.previewNotice} />
      )}
      {integrationPending && !isDevPreview && (
        <UnavailableBanner
          title={copy.integrationPendingTitle}
          detail={copy.integrationPendingBody}
        />
      )}
      <UnavailableBanner title={copy.advisoryBannerTitle} detail={copy.advisoryBannerBody} />

      {/* Summary KPIs (supported directly by Phase 3 contract) */}
      {isLoading ? (
        <LoadingSkeleton variant="cards" />
      ) : error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={onRetry}
          onSignIn={onSignIn}
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KPIStatCard
              label={copy.kpiRecurringHotspots}
              value={listData ? kpiStats.recurringCount : '—'}
              subtitle={
                listData
                  ? `${copy.kpiRecurringHint} · ${listData.total_records_evaluated} evaluated`
                  : copy.kpiRecurringHint
              }
              tone="rose"
              icon={<Repeat className="h-4 w-4" aria-hidden="true" />}
            />
            <KPIStatCard
              label={copy.kpiDistinctIncidents}
              value={listData ? kpiStats.distinctIncidents : '—'}
              subtitle={
                kpiStats.isPartialPage
                  ? `${copy.kpiDistinctHint} (current page only)`
                  : copy.kpiDistinctHint
              }
              tone="lavender"
              icon={<Layers className="h-4 w-4" aria-hidden="true" />}
            />
            <KPIStatCard
              label={copy.kpiPriorResolutions}
              value={listData ? kpiStats.priorResolutions : '—'}
              subtitle={
                kpiStats.isPartialPage
                  ? `${copy.kpiPriorResHint} (current page only)`
                  : copy.kpiPriorResHint
              }
              tone="emerald"
              icon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
            />
            <KPIStatCard
              label={copy.kpiRelatedPatterns}
              value={listData ? kpiStats.relatedPatterns : '—'}
              subtitle={
                kpiStats.isPartialPage
                  ? `${copy.kpiRelatedHint} (current page only)`
                  : copy.kpiRelatedHint
              }
              tone="amber"
              icon={<GitBranch className="h-4 w-4" aria-hidden="true" />}
            />
          </div>

          {/* Filters */}
          <section
            aria-label={copy.filtersTitle}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3 dark:border-slate-800 dark:bg-[#111C33]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                {copy.filtersTitle}
              </h2>
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-[#0F766E] hover:underline dark:text-teal-300"
              >
                {copy.filterReset}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <SearchInput
                value={filters.localityQuery}
                onChange={(localityQuery) => onFilterChange({ ...filters, localityQuery })}
                placeholder={copy.filterLocalityPlaceholder}
                className="lg:col-span-2"
              />

              <FilterDropdown
                label={copy.filterCategoryLabel}
                value={filters.categoryId}
                options={effectiveCategories}
                onChange={(categoryId) => onFilterChange({ ...filters, categoryId })}
                allLabel={copy.filterAllCategories}
              />

              {/* District-wide Admin sees department filter; department-scoped users NEVER see unrestricted selector */}
              {!isDepartmentLocked ? (
                <FilterDropdown
                  label={copy.filterDepartmentLabel}
                  value={filters.departmentId}
                  options={effectiveDepartments}
                  onChange={(departmentId) => onFilterChange({ ...filters, departmentId })}
                  allLabel={copy.filterAllDepartments}
                />
              ) : (
                <div className="flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs font-semibold text-[#0F766E] dark:border-teal-700/60 dark:bg-teal-950/40 dark:text-teal-200">
                  <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{lockedDepartmentId ?? 'Assigned Department'}</span>
                </div>
              )}

              <FilterDropdown
                label={copy.filterTimeRangeLabel}
                value={filters.lookbackDays}
                options={[
                  { value: '365', label: copy.range1Year },
                  { value: '730', label: copy.range2Years },
                  { value: '1095', label: copy.range3Years },
                  { value: 'all', label: copy.rangeAll },
                ]}
                onChange={(lookbackDays) => onFilterChange({ ...filters, lookbackDays })}
                allLabel={copy.range3Years}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <FilterDropdown
                label={copy.filterStatusLabel}
                value={filters.status}
                options={ALL_STATUSES.map((s) => ({ value: s, label: copy.statusLabels[s] }))}
                onChange={(status) =>
                  onFilterChange({ ...filters, status: status as '' | RecurrenceStatus })
                }
                allLabel={copy.filterAllStatuses}
              />

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-[#D8DCEB]">
                <input
                  type="checkbox"
                  checked={filters.includeNonRecurring}
                  onChange={(e) =>
                    onFilterChange({ ...filters, includeNonRecurring: e.target.checked })
                  }
                  className="h-4 w-4 rounded accent-[#0F766E]"
                />
                <span>{copy.filterShowNonRecurring}</span>
              </label>
            </div>
          </section>

          {/* Hotspot List / Table */}
          {!listData || listData.items.length === 0 ? (
            <EmptyState title={copy.emptyTitle} description={copy.emptyDesc} />
          ) : visibleItems.length === 0 ? (
            <EmptyState
              title={copy.noRecurringTitle}
              description={copy.noRecurringDesc}
              actionLabel={
                !filters.includeNonRecurring && listData.single_incident_cluster_count > 0
                  ? copy.filterShowNonRecurring
                  : undefined
              }
              onAction={
                !filters.includeNonRecurring && listData.single_incident_cluster_count > 0
                  ? () => onFilterChange({ ...filters, includeNonRecurring: true })
                  : undefined
              }
            />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead className="border-b border-slate-200 bg-[#F8F7F4] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300">
                    <tr>
                      <th className="px-4 py-3">{copy.colLocality}</th>
                      <th className="px-4 py-3">{copy.colCategory}</th>
                      <th className="px-4 py-3">{copy.colComplaintsVsIncidents}</th>
                      <th className="px-4 py-3">{copy.colPriorResolutions}</th>
                      <th className="px-4 py-3">{copy.colDateRange}</th>
                      <th className="px-4 py-3">{copy.colStatus}</th>
                      <th className="px-4 py-3 text-right">{copy.colAction}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                    {visibleItems.map((item) => {
                      const isSelected = selectedHotspot?.hotspot_id === item.hotspot_id;
                      return (
                        <tr
                          key={item.hotspot_id}
                          className={`transition ${
                            isSelected
                              ? 'bg-teal-50/70 dark:bg-teal-950/35'
                              : 'hover:bg-[#F8F7F4] dark:hover:bg-slate-900/50'
                          }`}
                        >
                          <td className="px-4 py-3.5 align-top">
                            <p className="font-semibold text-[#0F172A] dark:text-white">
                              {item.display_locality}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.display_taluka} ·{' '}
                              <span className="font-mono">{item.hotspot_id}</span>
                            </p>
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <p className="font-medium text-[#0F172A] dark:text-white">
                              {item.primary_category_label}
                            </p>
                            {item.related_categories.length > 0 && (
                              <p className="mt-0.5 text-[11px] text-[#0F766E] dark:text-teal-300">
                                Related: {item.related_categories.join(', ')} (unconfirmed)
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <p className="font-semibold text-[#0F172A] dark:text-white">
                              {item.total_grievance_count} {copy.totalComplaints}
                            </p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">
                              {item.distinct_incident_count} {copy.distinctIncidents}
                              {item.same_incident_duplicate_count > 0
                                ? ` · ${item.same_incident_duplicate_count} ${copy.duplicateReports}`
                                : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 align-top font-semibold text-[#0F172A] dark:text-white">
                            {item.previous_resolution_count}
                            {item.median_return_days !== null && (
                              <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                Median {item.median_return_days}d return
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatShortDate(item.first_incident_date)} →{' '}
                            {formatShortDate(item.most_recent_incident_date)}
                          </td>
                          <td className="px-4 py-3.5 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <RecurrenceStatusBadge status={item.recurrence_status} copy={copy} />
                              <StrengthIndicatorBadge
                                indicator={item.recurrence_strength_indicator}
                              />
                              <EvidenceQualityBadge quality={item.evidence_quality} />
                              {item.uncertainty_flags.length > 0 && (
                                <span
                                  title={item.uncertainty_flags.join(', ')}
                                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300"
                                >
                                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                  {item.uncertainty_flags.length} note(s)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 align-top text-right">
                            <button
                              type="button"
                              onClick={() => onSelectHotspot(item.hotspot_id)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-700/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F766E] transition hover:bg-teal-50 dark:border-teal-600/50 dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-teal-950/40"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              {copy.inspectBtn}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Selected Hotspot Evidence Detail & AI Root-Cause Section */}
          {(detailLoading || detailError || selectedHotspot) && (
            <section
              aria-label={copy.detailTitle}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5 dark:border-slate-800 dark:bg-[#111C33]"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                <div>
                  <h2 className="text-lg font-bold text-[#0F172A] dark:text-white">
                    {selectedHotspot
                      ? `${selectedHotspot.display_locality}, ${selectedHotspot.display_taluka}`
                      : copy.detailTitle}
                  </h2>
                  {selectedHotspot && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-[#0F766E] dark:text-teal-300">
                        {selectedHotspot.hotspot_id}
                      </span>
                      <RecurrenceStatusBadge
                        status={selectedHotspot.recurrence_status}
                        copy={copy}
                      />
                      <EvidenceQualityBadge quality={selectedHotspot.evidence.evidence_quality} />
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onClearSelection}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  {copy.detailBack}
                </button>
              </div>

              {detailLoading ? (
                <LoadingSkeleton variant="detail" />
              ) : detailError ? (
                <ErrorState message={detailError} onRetry={onRetry} />
              ) : selectedHotspot ? (
                <div className="space-y-6">
                  <RecurrenceTimelinePanel hotspot={selectedHotspot} copy={copy} />
                  <RootCauseAnalysisPanel
                    hotspotId={selectedHotspot.hotspot_id}
                    analysis={analysis}
                    analysisState={analysisState}
                    analysisError={analysisError}
                    onAnalyze={onAnalyze}
                    analyzeDisabled={integrationPending && !isDevPreview}
                    copy={copy}
                  />
                </div>
              ) : null}
            </section>
          )}

          {/* Privacy & Excluded Sensitive Safeguard Footer */}
          <UnavailableBanner title={copy.privacyNoteTitle} detail={copy.privacyNoteBody} />
        </>
      )}
    </div>
  );
}
