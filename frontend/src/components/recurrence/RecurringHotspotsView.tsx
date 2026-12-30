import { useMemo } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarRange,
  CheckCircle2,
  Clock,
  Eye,
  GitBranch,
  Info,
  Layers,
  MapPin,
  RefreshCw,
  Repeat,
  Shield,
  SlidersHorizontal,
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

function cardAccentBorder(status: RecurrenceStatus): string {
  switch (status) {
    case 'RECURRING_AFTER_REPAIR':
      return 'border-l-rose-500';
    case 'DISTINCT_INCIDENTS_NO_PRIOR_RESOLUTION':
      return 'border-l-amber-500';
    case 'SINGLE_INCIDENT_CLUSTER':
    case 'REOPENED_SINGLE_INCIDENT':
      return 'border-l-sky-500';
    case 'UNCERTAIN_BOUNDARY':
      return 'border-l-amber-600';
    default:
      return 'border-l-slate-400';
  }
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

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.localityQuery.trim()) count += 1;
    if (filters.categoryId) count += 1;
    if (!isDepartmentLocked && filters.departmentId) count += 1;
    if (filters.lookbackDays !== '1095') count += 1;
    if (filters.status) count += 1;
    if (filters.includeNonRecurring) count += 1;
    return count;
  }, [filters, isDepartmentLocked]);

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
    <div className="space-y-5">
      <Breadcrumbs
        items={[
          { label: breadcrumbHomeLabel, to: breadcrumbHomeTo },
          { label: copy.navLabel },
        ]}
      />

      {/* Hero Command Header */}
      <header className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-3xl space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-[11px] font-bold text-[#6554D0] dark:border-violet-700/60 dark:bg-violet-950/50 dark:text-violet-200">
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
              {listData && (
                <span className="rounded-full border border-slate-200 bg-[#F8F7F4] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {listData.total_records_evaluated} records scanned
                </span>
              )}
            </div>

            <h1 className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl dark:text-white">
              {copy.pageTitle}
            </h1>
            <p className="text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-slate-300">
              {portal === 'admin' ? copy.adminSubtitle : copy.departmentSubtitle}
            </p>

            {onRefresh && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] shadow-2xs transition hover:border-violet-600 hover:bg-violet-50/60 disabled:opacity-55 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>
            )}
          </div>

          {/* Geometric Civic Intelligence Pattern Graphic */}
          <div
            aria-hidden="true"
            className="hidden shrink-0 rounded-xl border border-slate-200/80 bg-[#F8F7F4] p-3 lg:block dark:border-slate-800 dark:bg-slate-900/70"
          >
            <svg
              width="212"
              height="104"
              viewBox="0 0 212 104"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="text-[#6554D0] dark:text-violet-400"
            >
              <path
                d="M16 84H196M16 54H196M16 24H196"
                stroke="currentColor"
                strokeOpacity="0.12"
                strokeDasharray="3 4"
              />
              <path
                d="M28 74C52 38 76 62 104 34C132 10 154 54 184 26"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M28 74C64 78 88 76 116 66C142 56 164 68 184 52"
                stroke="#D97706"
                strokeOpacity="0.7"
                strokeWidth="1.5"
                strokeDasharray="4 3"
                strokeLinecap="round"
              />
              <circle cx="28" cy="74" r="5" fill="#FFFFFF" stroke="currentColor" strokeWidth="2.5" />
              <circle cx="104" cy="34" r="6" fill="#6554D0" stroke="#FFFFFF" strokeWidth="2" />
              <circle cx="184" cy="26" r="5.5" fill="#D97706" stroke="#FFFFFF" strokeWidth="2" />
              <circle cx="116" cy="66" r="4" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2" />
              <circle cx="184" cy="52" r="4" fill="#FFFFFF" stroke="#D97706" strokeWidth="2" />
            </svg>
          </div>
        </div>
      </header>

      {/* Compact Advisory & Scope Banners */}
      <div className="space-y-2.5">
        {isDevPreview && (
          <UnavailableBanner title={copy.previewBadge} detail={copy.previewNotice} />
        )}
        {integrationPending && !isDevPreview && (
          <UnavailableBanner
            title={copy.integrationPendingTitle}
            detail={copy.integrationPendingBody}
          />
        )}
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/90 bg-amber-50/75 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/25 dark:text-amber-100">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <div className="leading-relaxed">
            <span className="font-bold">{copy.advisoryBannerTitle}: </span>
            <span className="opacity-90">{copy.advisoryBannerBody}</span>
          </div>
        </div>
      </div>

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
            {/* KPI 1: Recurring Hotspots */}
            <div className="ext6-animate-in ext6-card-hover rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {copy.kpiRecurringHotspots}
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                  <Repeat className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F172A] dark:text-white">
                {listData ? kpiStats.recurringCount : '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {listData
                  ? `${copy.kpiRecurringHint} · ${listData.total_records_evaluated} evaluated`
                  : copy.kpiRecurringHint}
              </p>
            </div>

            {/* KPI 2: Distinct Incidents */}
            <div className="ext6-animate-in ext6-card-hover rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {copy.kpiDistinctIncidents}
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[#0F172A] dark:bg-slate-800 dark:text-slate-200">
                  <Layers className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F172A] dark:text-white">
                {listData ? kpiStats.distinctIncidents : '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {kpiStats.isPartialPage
                  ? `${copy.kpiDistinctHint} (current page only)`
                  : copy.kpiDistinctHint}
              </p>
            </div>

            {/* KPI 3: Prior Resolutions */}
            <div className="ext6-animate-in ext6-card-hover rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {copy.kpiPriorResolutions}
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F172A] dark:text-white">
                {listData ? kpiStats.priorResolutions : '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {kpiStats.isPartialPage
                  ? `${copy.kpiPriorResHint} (current page only)`
                  : copy.kpiPriorResHint}
              </p>
            </div>

            {/* KPI 4: Related-Category Links */}
            <div className="ext6-animate-in ext6-card-hover rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
              <div className="flex items-start justify-between gap-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {copy.kpiRelatedPatterns}
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                  <GitBranch className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F172A] dark:text-white">
                {listData ? kpiStats.relatedPatterns : '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {kpiStats.isPartialPage
                  ? `${copy.kpiRelatedHint} (current page only)`
                  : copy.kpiRelatedHint}
              </p>
            </div>
          </div>

          {/* Compact Filter Control Bar */}
          <section
            aria-label={copy.filtersTitle}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3 dark:border-slate-800 dark:bg-[#111C33]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal
                  className="h-3.5 w-3.5 text-[#6554D0] dark:text-violet-300"
                  aria-hidden="true"
                />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  {copy.filtersTitle}
                </h2>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-bold tabular-nums text-[#6554D0] dark:bg-violet-950/60 dark:text-violet-200">
                    {activeFilterCount} active
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-semibold text-[#6554D0] hover:underline dark:text-violet-300"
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
                <div className="flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-2 text-xs font-semibold text-[#6554D0] dark:border-violet-700/60 dark:bg-violet-950/40 dark:text-violet-200">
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

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-2.5 dark:border-slate-800/80">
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
                  className="h-4 w-4 rounded accent-[#6554D0]"
                />
                <span>{copy.filterShowNonRecurring}</span>
              </label>
            </div>
          </section>

          {/* Hotspot Card Grid (Replaces Long Table) */}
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
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {visibleItems.map((item) => {
                const isSelected = selectedHotspot?.hotspot_id === item.hotspot_id;
                const totalComplaints = Math.max(item.total_grievance_count, 1);
                const distinctRatioPct = Math.min(
                  100,
                  Math.round((item.distinct_incident_count / totalComplaints) * 100)
                );

                return (
                  <article
                    key={item.hotspot_id}
                    className={`ext6-animate-in ext6-card-hover flex flex-col justify-between rounded-2xl border border-l-4 p-4 sm:p-5 shadow-xs transition ${cardAccentBorder(
                      item.recurrence_status
                    )} ${
                      isSelected
                        ? 'border-violet-500 bg-violet-50/40 ring-2 ring-violet-500/20 dark:border-violet-500 dark:bg-violet-950/30'
                        : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111C33]'
                    }`}
                  >
                    <div className="space-y-3.5">
                      {/* Card Header: Location + Status */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <MapPin
                              className="h-4 w-4 shrink-0 text-[#6554D0] dark:text-violet-300"
                              aria-hidden="true"
                            />
                            <h3 className="truncate text-base font-bold text-[#0F172A] dark:text-white">
                              {item.display_locality}
                            </h3>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {item.display_taluka} ·{' '}
                            <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">
                              {item.hotspot_id}
                            </span>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <RecurrenceStatusBadge status={item.recurrence_status} copy={copy} />
                          <StrengthIndicatorBadge
                            indicator={item.recurrence_strength_indicator}
                          />
                        </div>
                      </div>

                      {/* Category & Unconfirmed Cross-Category Tag */}
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-[#0F172A] dark:text-white">
                          {item.primary_category_label}
                        </p>
                        {item.related_categories.length > 0 && (
                          <p className="text-[11px] text-[#6554D0] dark:text-violet-300">
                            Related: {item.related_categories.join(', ')} (unconfirmed)
                          </p>
                        )}
                      </div>

                      {/* Visual Metrics Strip */}
                      <div className="rounded-xl border border-slate-200/80 bg-[#F8F7F4] p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900/60">
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <p className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                              {item.total_grievance_count} {copy.totalComplaints}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                              {item.distinct_incident_count} {copy.distinctIncidents}
                              {item.same_incident_duplicate_count > 0
                                ? ` · ${item.same_incident_duplicate_count} ${copy.duplicateReports}`
                                : ''}
                            </p>
                          </div>

                          <div>
                            <p className="font-bold tabular-nums text-[#0F172A] dark:text-white">
                              {item.previous_resolution_count}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {copy.colPriorResolutions}
                            </p>
                            {item.median_return_days !== null && (
                              <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                                Median {item.median_return_days}d return
                              </p>
                            )}
                          </div>

                          <div>
                            <p className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <CalendarRange className="h-3 w-3 shrink-0" aria-hidden="true" />
                              {copy.colDateRange}
                            </p>
                            <p className="mt-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                              {formatShortDate(item.first_incident_date)} →{' '}
                              {formatShortDate(item.most_recent_incident_date)}
                            </p>
                          </div>
                        </div>

                        {/* Proportion Visual Bar: Distinct Incidents vs Total Complaints */}
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-[#6554D0] transition-all duration-300 dark:bg-violet-400"
                            style={{ width: `${distinctRatioPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Card Footer: Confidence + Notes + Inspect CTA */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <EvidenceQualityBadge quality={item.evidence_quality} />
                        {item.uncertainty_flags.length > 0 && (
                          <span
                            title={item.uncertainty_flags.join(', ')}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200"
                          >
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            {item.uncertainty_flags.length} note(s)
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectHotspot(item.hotspot_id)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                          isSelected
                            ? 'border-[#6554D0] bg-[#6554D0] text-white dark:border-violet-500 dark:bg-violet-600'
                            : 'border-violet-700/30 bg-white text-[#6554D0] hover:bg-violet-50 dark:border-violet-600/50 dark:bg-slate-900 dark:text-violet-300 dark:hover:bg-violet-950/40'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        {copy.inspectBtn}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Selected Hotspot Investigation Workspace */}
          {(detailLoading || detailError || selectedHotspot) && (
            <section
              aria-label={copy.detailTitle}
              className="ext6-animate-in overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111C33]"
            >
              {/* Investigation Workspace Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-[#F8F7F4] px-5 py-4 dark:border-slate-800 dark:bg-slate-900/75">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#6554D0] dark:text-violet-300">
                    {copy.detailTitle}
                  </p>
                  <h2 className="mt-0.5 text-lg font-bold text-[#0F172A] dark:text-white">
                    {selectedHotspot
                      ? `${selectedHotspot.display_locality}, ${selectedHotspot.display_taluka}`
                      : copy.detailTitle}
                  </h2>
                  {selectedHotspot && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-[#6554D0] dark:border-slate-700 dark:bg-slate-900 dark:text-violet-300">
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  {copy.detailBack}
                </button>
              </div>

              <div className="p-5">
                {detailLoading ? (
                  <LoadingSkeleton variant="detail" />
                ) : detailError ? (
                  <ErrorState message={detailError} onRetry={onRetry} />
                ) : selectedHotspot ? (
                  <div className="space-y-6">
                    {/* Quick Investigation Summary Strip */}
                    <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-[#F8F7F4] p-3.5 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900/60">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {copy.totalComplaints}
                        </p>
                        <p className="mt-0.5 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                          {selectedHotspot.total_grievance_count}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {copy.distinctIncidents}
                        </p>
                        <p className="mt-0.5 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                          {selectedHotspot.distinct_incident_count}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {copy.colPriorResolutions}
                        </p>
                        <p className="mt-0.5 text-lg font-bold tabular-nums text-[#0F172A] dark:text-white">
                          {selectedHotspot.previous_resolution_count}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {copy.colDateRange}
                        </p>
                        <p className="mt-1 text-xs font-semibold text-[#0F172A] dark:text-white">
                          {formatShortDate(selectedHotspot.first_incident_date)} →{' '}
                          {formatShortDate(selectedHotspot.most_recent_incident_date)}
                        </p>
                      </div>
                    </div>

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
              </div>
            </section>
          )}

          {/* Privacy & Excluded Sensitive Safeguard Footer */}
          <UnavailableBanner title={copy.privacyNoteTitle} detail={copy.privacyNoteBody} />
        </>
      )}
    </div>
  );
}
