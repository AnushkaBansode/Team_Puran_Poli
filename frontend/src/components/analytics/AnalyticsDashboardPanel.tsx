import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  FlaskConical,
  Info,
  RefreshCw,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { getAnalyticsCopy } from '../../i18n/analyticsCopy';
import {
  analyticsService,
  classifyAnalyticsError,
  type AnalyticsServiceClient,
} from '../../services/analyticsService';
import {
  EMPTY_ANALYTICS_FILTERS,
  type AnalyticsErrorState,
  type AnalyticsExportSection,
  type AnalyticsFilterValues,
  type AnalyticsPreviewModeConfig,
  type AnalyticsSummary,
} from '../../types/analytics';
import type { ActorType } from '../../types/grievance';
import {
  buildExportFilename,
  serializeExportBundleToCsv,
  serializeExportTableToCsv,
  triggerCsvDownload,
} from '../../utils/analyticsCsv';
import { AnalyticsCategoryDistribution } from './AnalyticsCategoryDistribution';
import { AnalyticsDepartmentBreakdown } from './AnalyticsDepartmentBreakdown';
import { AnalyticsExportMenu } from './AnalyticsExportMenu';
import { AnalyticsFilterBar } from './AnalyticsFilterBar';
import { AnalyticsKpiRow } from './AnalyticsKpiRow';
import { AnalyticsLocationDistribution } from './AnalyticsLocationDistribution';
import { AnalyticsMonthlyTrendChart } from './AnalyticsMonthlyTrendChart';
import { AnalyticsPrivacyAndSlaNotice } from './AnalyticsPrivacyAndSlaNotice';
import {
  AnalyticsEmptyState,
  AnalyticsErrorView,
  AnalyticsLoadingSkeleton,
} from './AnalyticsStateViews';
import { AnalyticsStatusBreakdown } from './AnalyticsStatusBreakdown';

export interface AnalyticsDashboardPanelProps {
  /** Override API client for isolated tests or local dev preview harness. */
  client?: AnalyticsServiceClient;
  /** Role hint passed to `apiClient` when requesting bearer token. */
  authRole?: ActorType;
  /** Optional sign-in callback surfaced on 401 Unauthorized responses. */
  onSignInClick?: () => void;
  /** Optional externally injected banner (e.g., dev-only synthetic preview warning). */
  previewBanner?: ReactNode;
  /** Dev-preview-only config so static fixtures never impersonate live DB data or filtered exports. */
  previewConfig?: AnalyticsPreviewModeConfig;
  /** Custom export downloader override for tests. */
  onCsvExported?: (filename: string, csvContent: string) => void;
}

export function AnalyticsDashboardPanel({
  client = analyticsService,
  authRole = 'SUPERVISOR',
  onSignInClick,
  previewBanner,
  previewConfig,
  onCsvExported,
}: AnalyticsDashboardPanelProps) {
  const { language } = useLanguage();
  const copy = getAnalyticsCopy(language);

  const [draftFilters, setDraftFilters] = useState<AnalyticsFilterValues>(EMPTY_ANALYTICS_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<AnalyticsFilterValues>(EMPTY_ANALYTICS_FILTERS);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AnalyticsErrorState | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadAnalytics = useCallback(
    async (filters: AnalyticsFilterValues, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      setExportFeedback(null);
      try {
        const result = await client.fetchSummary(filters, { authRole, signal });
        if (!signal?.aborted) {
          setSummary(result);
        }
      } catch (err) {
        if (signal?.aborted) return;
        setSummary(null);
        setError(classifyAnalyticsError(err));
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [client, authRole]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAnalytics(appliedFilters, controller.signal);
    return () => controller.abort();
  }, [appliedFilters, reloadNonce, loadAnalytics]);

  const handleDraftChange = (patch: Partial<AnalyticsFilterValues>) => {
    setValidationError(null);
    setDraftFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleApplyFilters = () => {
    if (draftFilters.date_from && draftFilters.date_to && draftFilters.date_from > draftFilters.date_to) {
      setValidationError(copy.filters.invalidDateRange);
      return;
    }
    setValidationError(null);
    setAppliedFilters({ ...draftFilters });
  };

  const handleResetFilters = () => {
    setValidationError(null);
    setDraftFilters(EMPTY_ANALYTICS_FILTERS);
    setAppliedFilters(EMPTY_ANALYTICS_FILTERS);
  };

  const handleExport = async (section: AnalyticsExportSection | 'all') => {
    setExporting(true);
    setExportFeedback(null);
    try {
      const bundle = await client.fetchExportBundle(appliedFilters, { authRole });
      const activePreviewConfig = previewConfig
        ? {
            ...previewConfig,
            exportOriginLabel: bundle.is_synthetic_data
              ? ('PREVIEW_STATIC_SYNTHETIC_DEMO' as const)
              : ('PREVIEW_STATIC_LIVE_FORMAT' as const),
            exportFilenameTag: bundle.is_synthetic_data
              ? ('preview-static-synthetic-demo' as const)
              : ('preview-static-live-format' as const),
          }
        : undefined;
      const selectedControls = activePreviewConfig
        ? {
            dataset: appliedFilters.dataset,
            date_from: appliedFilters.date_from || null,
            date_to: appliedFilters.date_to || null,
            department_id: appliedFilters.department_id || null,
            category_id: appliedFilters.category_id || null,
            taluka: appliedFilters.taluka || null,
            locality: appliedFilters.locality || null,
            status: appliedFilters.status || null,
          }
        : undefined;
      const filename = buildExportFilename(bundle, section, activePreviewConfig);
      const csv =
        section === 'all'
          ? serializeExportBundleToCsv(bundle, {
              previewConfig: activePreviewConfig,
              selectedControls,
            })
          : serializeExportTableToCsv(bundle.tables[section], {
              previewConfig: activePreviewConfig,
            });
      if (onCsvExported) {
        onCsvExported(filename, csv);
      } else {
        triggerCsvDownload(filename, csv);
      }
      setExportFeedback({ kind: 'ok', text: `${copy.exportSuccessPrefix} ${filename}` });
    } catch {
      setExportFeedback({ kind: 'err', text: copy.exportError });
    } finally {
      setExporting(false);
    }
  };

  const isEmpty =
    summary !== null &&
    !summary.status_summary.suppressed &&
    summary.status_summary.total_count === 0 &&
    summary.monthly_trends.every((m) => (m.submissions ?? 0) === 0 && (m.resolutions ?? 0) === 0);

  const hasPartialData =
    summary !== null &&
    ((summary.sla_performance.resolved_missing_sla_baseline_count ?? 0) > 0 ||
      (summary.sla_performance.open_missing_due_at_count ?? 0) > 0 ||
      (summary.sla_performance.open_without_prediction_count ?? 0) > 0 ||
      (summary.is_synthetic_data && !summary.sla_performance.predicted_at_risk_available));

  const dateRangePill =
    appliedFilters.date_from || appliedFilters.date_to
      ? `${appliedFilters.date_from || copy.dateRangeStart} → ${appliedFilters.date_to || copy.dateRangeLatest}`
      : copy.dateRangeAll;

  return (
    <div className="space-y-4 overflow-x-clip">
      {previewBanner}

      {/* Executive Header (compact vertical footprint; no overflow-hidden so export menu stays unclipped) */}
      <header className="relative rounded-xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-700/70 dark:bg-[#0F1530]">
        <div
          aria-hidden="true"
          className="h-1 w-full rounded-t-xl bg-gradient-to-r from-[#171B3D] via-indigo-700 to-teal-600 dark:from-indigo-500 dark:via-indigo-400 dark:to-teal-400"
        />
        <div className="flex flex-col justify-between gap-3 px-5 py-3.5 lg:flex-row lg:items-center">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-indigo-800 dark:text-indigo-300">
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              {copy.headerEyebrow}
            </p>
            <h1 className="mt-0.5 text-xl font-bold tracking-tight text-[#0B1026] sm:text-2xl dark:text-white">
              {copy.title}
            </h1>
            <p className="mt-0.5 max-w-2xl text-xs leading-snug text-slate-600 dark:text-slate-300/90">
              {copy.subtitle}
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
              {summary ? (
                previewConfig ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-400/70 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-900 dark:border-amber-500/45 dark:bg-amber-950/50 dark:text-amber-200">
                    <FlaskConical className="h-3 w-3" aria-hidden="true" />
                    {summary.is_synthetic_data
                      ? previewConfig.syntheticFormatBadgeLabel
                      : previewConfig.liveFormatBadgeLabel}
                  </span>
                ) : summary.is_synthetic_data ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-400/70 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-900 dark:border-amber-500/45 dark:bg-amber-950/50 dark:text-amber-200">
                    <FlaskConical className="h-3 w-3" aria-hidden="true" />
                    {copy.datasetSynthetic}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-teal-500/40 bg-teal-50 px-2.5 py-0.5 font-semibold text-teal-800 dark:border-teal-400/35 dark:bg-teal-950/50 dark:text-teal-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-teal-600 dark:bg-teal-400" />
                    {copy.datasetLive}
                  </span>
                )
              ) : null}

              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-slate-700 dark:border-slate-700 dark:bg-[#171E3E] dark:text-slate-200">
                <CalendarClock className="h-3 w-3 text-slate-600 dark:text-indigo-300" aria-hidden="true" />
                {dateRangePill}
              </span>

              <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-slate-600 dark:border-slate-700 dark:bg-[#171E3E] dark:text-slate-200">
                {copy.timezoneLabel}: {summary?.timezone ?? 'Asia/Kolkata'}
              </span>
            </div>
          </div>

          <div className="relative flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
            <button
              type="button"
              disabled={loading}
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-55 lg:h-9 dark:border-slate-600 dark:bg-[#171E3E] dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{copy.refreshBtn}</span>
            </button>
            <AnalyticsExportMenu
              copy={copy}
              disabled={loading || !summary || Boolean(error)}
              exporting={exporting}
              onExport={(section) => void handleExport(section)}
            />
          </div>
        </div>
      </header>

      {/* Export Feedback */}
      {exportFeedback ? (
        <div
          role={exportFeedback.kind === 'err' ? 'alert' : 'status'}
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium ${
            exportFeedback.kind === 'ok'
              ? 'border-teal-300/80 bg-teal-50 text-teal-900 dark:border-teal-500/40 dark:bg-teal-950/40 dark:text-teal-200'
              : 'border-rose-300/80 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          {exportFeedback.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="break-all">{exportFeedback.text}</span>
        </div>
      ) : null}

      {/* Shared Interactive Filter Toolbar */}
      <AnalyticsFilterBar
        copy={copy}
        draft={draftFilters}
        applied={appliedFilters}
        options={summary?.filter_options ?? null}
        enforcedDepartmentId={summary?.applied_filters.enforced_department_id ?? null}
        validationError={validationError}
        disabled={loading}
        datasetLiveLabel={previewConfig ? copy.preview.datasetLiveBtn : undefined}
        datasetSyntheticLabel={previewConfig ? copy.preview.datasetSyntheticBtn : undefined}
        onDraftChange={handleDraftChange}
        onApply={handleApplyFilters}
        onReset={handleResetFilters}
      />

      {/* Synthetic Dataset Separation Banner */}
      {summary?.is_synthetic_data ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-400/70 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 dark:border-amber-500/45 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <p className="font-medium leading-relaxed">{copy.datasetBannerSynthetic}</p>
        </div>
      ) : null}

      {/* Narrow Privacy Suppression Banner */}
      {summary?.privacy.narrow_query_suppressed ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-slate-300 bg-slate-100/90 px-4 py-2.5 text-xs text-slate-800 dark:border-slate-600 dark:bg-slate-800/70 dark:text-slate-200"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-600 dark:text-slate-300" aria-hidden="true" />
          <p className="font-medium">{copy.privacyPanel.narrowSuppressedBanner}</p>
        </div>
      ) : null}

      {/* Main Content States */}
      {loading ? (
        <AnalyticsLoadingSkeleton copy={copy} />
      ) : error ? (
        <AnalyticsErrorView
          copy={copy}
          error={error}
          onRetry={() => setReloadNonce((n) => n + 1)}
          onSignIn={onSignInClick}
        />
      ) : !summary || isEmpty ? (
        <AnalyticsEmptyState copy={copy} onReset={handleResetFilters} />
      ) : (
        <div className="space-y-5">
          {hasPartialData ? (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-[#111735] dark:text-slate-300">
              <Info className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              <span>{copy.states.partialDataNotice}</span>
            </div>
          ) : null}

          {/* KPI Strip */}
          <AnalyticsKpiRow
            copy={copy}
            statusSummary={summary.status_summary}
            sla={summary.sla_performance}
            isSyntheticData={summary.is_synthetic_data}
            totalSubOverride={previewConfig?.totalKpiSubLabel}
          />

          {/* Prominent Monthly Trends Chart */}
          <AnalyticsMonthlyTrendChart
            copy={copy}
            trends={summary.monthly_trends}
            timezone={summary.timezone}
          />

          {/* Row 1: Department Comparison (7) + Status Breakdown (5) */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <AnalyticsDepartmentBreakdown
                copy={copy}
                departments={summary.department_stats}
                isSyntheticData={summary.is_synthetic_data}
              />
            </div>
            <div className="lg:col-span-5">
              <AnalyticsStatusBreakdown
                copy={copy}
                statusSummary={summary.status_summary}
                isSyntheticData={summary.is_synthetic_data}
              />
            </div>
          </div>

          {/* Row 2: Geographic Distribution (6) + Category Distribution (6) */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <AnalyticsLocationDistribution
              copy={copy}
              talukas={summary.taluka_distribution}
              localities={summary.locality_distribution}
            />
            <AnalyticsCategoryDistribution
              copy={copy}
              categories={summary.category_distribution}
            />
          </div>

          {/* Governance: SLA Provenance + Privacy Safeguards */}
          <AnalyticsPrivacyAndSlaNotice
            copy={copy}
            sla={summary.sla_performance}
            privacy={summary.privacy}
            isSyntheticData={summary.is_synthetic_data}
            enforcedDepartmentId={summary.applied_filters.enforced_department_id}
            warnings={summary.warnings}
          />

          <p className="text-right font-mono text-[10px] text-slate-500 dark:text-slate-400">
            {copy.asOfLabel}: {summary.as_of_local}
          </p>
        </div>
      )}
    </div>
  );
}
