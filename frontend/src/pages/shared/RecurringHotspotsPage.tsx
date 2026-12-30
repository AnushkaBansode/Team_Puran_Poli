import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  getExplicitStaffSession,
  isDepartmentSupervisorSession,
  isDistrictAdminSession,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { recurrenceService } from '../../services/recurrenceService';
import type { CategoryMasterRecord, DepartmentRecord } from '../../types/grievance';
import type {
  HotspotFilterValues,
  HotspotListResponse,
  HotspotRootCauseAnalysisOut,
  RecurrenceAnalysisState,
  RecurringHotspotResult,
} from '../../types/recurrence';
import { RecurringHotspotsView } from '../../components/recurrence/RecurringHotspotsView';

interface RecurringHotspotsPageProps {
  portal: 'admin' | 'department';
  devPreview?: boolean;
}

type PreviewModule = typeof import('../../components/recurrence/recurrencePreviewFixtures');

function parseLookbackDays(raw: string): number | null {
  if (!raw || raw === 'all') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1095;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/**
 * Shared Phase 5 page shell for Collector/Admin and Department portals.
 *
 * - Normal protected routes fetch live authorized data from Phase 3 endpoints
 *   (/api/recurrence/hotspots, /{id}, /{id}/analyze) via recurrenceService.
 * - Development-only preview routes (/dev-preview/{admin,department}/recurring-hotspots)
 *   dynamically load clearly labelled synthetic fixtures strictly under
 *   import.meta.env.DEV && !import.meta.env.PROD and NEVER call live APIs.
 * - Never falls back silently to synthetic fixtures on API failure.
 */
export function RecurringHotspotsPage({
  portal,
  devPreview = false,
}: RecurringHotspotsPageProps) {
  const isDevPreview = devPreview && import.meta.env.DEV && !import.meta.env.PROD;

  const [sessionTick, setSessionTick] = useState(0);
  const staffSession = useMemo(
    () => (sessionTick >= 0 ? getExplicitStaffSession() : null),
    [sessionTick]
  );

  const isDistrictAdmin = isDistrictAdminSession(staffSession);
  const isDeptSupervisor = isDepartmentSupervisorSession(staffSession);
  const isAuthorizedForPortal =
    isDevPreview ||
    (portal === 'admin' ? isDistrictAdmin : isDistrictAdmin || isDeptSupervisor);

  const lockedDepartmentId =
    !isDevPreview && isDeptSupervisor ? staffSession?.departmentId ?? null : null;
  const isDepartmentLocked =
    portal === 'department' && (isDevPreview || Boolean(lockedDepartmentId));

  const [previewMod, setPreviewMod] = useState<PreviewModule | null>(null);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [categories, setCategories] = useState<CategoryMasterRecord[]>([]);

  const [filters, setFilters] = useState<HotspotFilterValues>({
    localityQuery: '',
    categoryId: '',
    departmentId: lockedDepartmentId ?? '',
    lookbackDays: '1095',
    status: '',
    includeNonRecurring: false,
  });

  // Live API state (strictly cleared on logout/role/scope changes or 401/403)
  const [liveList, setLiveList] = useState<HotspotListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [liveDetail, setLiveDetail] = useState<RecurringHotspotResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<HotspotRootCauseAnalysisOut | null>(null);
  const [analysisState, setAnalysisState] = useState<RecurrenceAnalysisState>('idle');
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  // Monotonic request guards + abort controllers prevent stale overlapping responses
  const listReqSeq = useRef(0);
  const detailReqSeq = useRef(0);
  const analyzeReqSeq = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);

  const clearAllLiveData = useCallback(() => {
    listAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    analyzeAbortRef.current?.abort();
    listReqSeq.current += 1;
    detailReqSeq.current += 1;
    analyzeReqSeq.current += 1;
    setListLoading(false);
    setDetailLoading(false);
    setLiveList(null);
    setSelectedId(null);
    setLiveDetail(null);
    setDetailError(null);
    setAnalysis(null);
    setAnalysisState('idle');
    setAnalysisError(null);
  }, []);

  // Load synthetic preview fixtures ONLY in dev-preview mode
  useEffect(() => {
    if (!import.meta.env.DEV || import.meta.env.PROD || !devPreview) return;
    let active = true;
    void import('../../components/recurrence/recurrencePreviewFixtures').then((mod) => {
      if (active) setPreviewMod(mod);
    });
    return () => {
      active = false;
    };
  }, [devPreview]);

  // Listen to auth/session changes to purge stale cross-role/cross-dept records immediately
  useEffect(() => {
    if (isDevPreview) return;
    const onAuthChanged = () => {
      clearAllLiveData();
      setSessionTick((n) => n + 1);
    };
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => {
      window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    };
  }, [clearAllLiveData, isDevPreview]);

  // Sync locked department filter when session department changes
  useEffect(() => {
    if (lockedDepartmentId) {
      setFilters((prev) =>
        prev.departmentId === lockedDepartmentId ? prev : { ...prev, departmentId: lockedDepartmentId }
      );
    }
  }, [lockedDepartmentId]);

  // Load non-blocking directory labels for filter dropdowns (live mode only)
  useEffect(() => {
    if (isDevPreview || !isAuthorizedForPortal) return;
    const ctrl = new AbortController();
    void recurrenceService
      .listReferenceDepartments(ctrl.signal)
      .then((rows) => setDepartments(rows))
      .catch(() => undefined);
    void recurrenceService
      .listReferenceCategories(ctrl.signal)
      .then((rows) => setCategories(rows))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [isAuthorizedForPortal, isDevPreview]);

  const fetchHotspotList = useCallback(async () => {
    if (isDevPreview) return;
    if (!isAuthorizedForPortal) {
      clearAllLiveData();
      return;
    }

    listAbortRef.current?.abort();
    const ctrl = new AbortController();
    listAbortRef.current = ctrl;
    const seq = ++listReqSeq.current;

    setListLoading(true);
    setListError(null);
    setIsAuthError(false);

    try {
      const resp = await recurrenceService.listRecurringHotspots(
        {
          // Never send client department_id for department-scoped supervisors; backend enforces token scope
          department_id: isDepartmentLocked ? undefined : filters.departmentId || undefined,
          category_id: filters.categoryId || undefined,
          status: filters.status || undefined,
          include_non_recurring: filters.includeNonRecurring || Boolean(filters.status),
          lookback_days: parseLookbackDays(filters.lookbackDays),
          limit: 200,
          offset: 0,
        },
        'SUPERVISOR',
        ctrl.signal
      );
      if (seq !== listReqSeq.current) return;
      setLiveList(resp);
    } catch (err) {
      if (isAbortError(err) || seq !== listReqSeq.current) return;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        clearAllLiveData();
        setIsAuthError(true);
        setListError(err.detail);
      } else {
        setLiveList(null);
        setListError(
          err instanceof Error ? err.message : 'Unable to load recurring hotspots from backend.'
        );
      }
    } finally {
      if (seq === listReqSeq.current) {
        setListLoading(false);
      }
    }
  }, [
    clearAllLiveData,
    filters.categoryId,
    filters.departmentId,
    filters.includeNonRecurring,
    filters.lookbackDays,
    filters.status,
    isAuthorizedForPortal,
    isDepartmentLocked,
    isDevPreview,
  ]);

  useEffect(() => {
    if (isDevPreview) return;
    void fetchHotspotList();
    return () => {
      listAbortRef.current?.abort();
    };
  }, [fetchHotspotList, isDevPreview]);

  // Cancel inflight detail/analysis requests on unmount
  useEffect(() => {
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      analyzeAbortRef.current?.abort();
    };
  }, []);

  const handleSelectHotspot = useCallback(
    async (hotspotId: string) => {
      detailAbortRef.current?.abort();
      analyzeAbortRef.current?.abort();
      analyzeReqSeq.current += 1;

      setSelectedId(hotspotId);
      setAnalysis(null);
      setAnalysisState('idle');
      setAnalysisError(null);
      setDetailError(null);

      if (isDevPreview) return;

      const ctrl = new AbortController();
      detailAbortRef.current = ctrl;
      const seq = ++detailReqSeq.current;
      setDetailLoading(true);
      setLiveDetail(null);

      try {
        const detail = await recurrenceService.getRecurringHotspotDetail(
          hotspotId,
          { lookback_days: parseLookbackDays(filters.lookbackDays) },
          'SUPERVISOR',
          ctrl.signal
        );
        if (seq !== detailReqSeq.current) return;
        setLiveDetail(detail.hotspot);
      } catch (err) {
        if (isAbortError(err) || seq !== detailReqSeq.current) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearAllLiveData();
          setIsAuthError(true);
          setListError(err.detail);
        } else if (err instanceof ApiError && err.status === 404) {
          setLiveDetail(null);
          setSelectedId(null);
          setDetailError(
            'This hotspot is no longer present in the latest records. The list has been refreshed.'
          );
          void fetchHotspotList();
        } else {
          setDetailError(
            err instanceof Error ? err.message : 'Unable to load hotspot evidence details.'
          );
        }
      } finally {
        if (seq === detailReqSeq.current) {
          setDetailLoading(false);
        }
      }
    },
    [clearAllLiveData, fetchHotspotList, filters.lookbackDays, isDevPreview]
  );

  const handleAnalyze = useCallback(
    async (hotspotId: string) => {
      // Prevent duplicate concurrent analysis requests
      if (analysisState === 'loading') return;

      if (isDevPreview) {
        if (!previewMod) return;
        if (hotspotId === previewMod.RECURRENCE_PREVIEW_ANALYSIS.hotspot_id) {
          setAnalysis(previewMod.RECURRENCE_PREVIEW_ANALYSIS);
          setAnalysisState('success');
        } else {
          const previewHotspot = previewMod.RECURRENCE_PREVIEW_DETAILS[hotspotId] ?? null;
          if (!previewHotspot) return;
          setAnalysis({
            ...previewMod.RECURRENCE_PREVIEW_ANALYSIS,
            hotspot_id: hotspotId,
            analysis_status: 'DEGRADED_FALLBACK',
            analysis_source: 'DETERMINISTIC_FALLBACK',
            ai_available: false,
            degraded_reason: 'no_post_repair_recurrence_preview',
            observed_recurring_pattern: previewHotspot.explanation,
            possible_root_causes: [],
            recommended_preventive_inspection:
              'SYNTHETIC PREVIEW: Recurrence after repair is not established for this single-incident cluster.',
            relevant_department_ids: previewHotspot.departments_involved,
            all_supporting_grievance_refs: previewHotspot.supporting_grievance_refs,
            hotspot: previewHotspot,
          });
          setAnalysisState('degraded');
        }
        return;
      }

      analyzeAbortRef.current?.abort();
      const ctrl = new AbortController();
      analyzeAbortRef.current = ctrl;
      const seq = ++analyzeReqSeq.current;

      setAnalysisState('loading');
      setAnalysisError(null);

      try {
        const result = await recurrenceService.analyzeRecurringHotspot(
          hotspotId,
          { lookback_days: parseLookbackDays(filters.lookbackDays) },
          'SUPERVISOR',
          ctrl.signal
        );
        if (seq !== analyzeReqSeq.current) return;
        setAnalysis(result);
        setLiveDetail(result.hotspot);
        setAnalysisState(result.analysis_status === 'DEGRADED_FALLBACK' ? 'degraded' : 'success');
      } catch (err) {
        if (isAbortError(err) || seq !== analyzeReqSeq.current) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearAllLiveData();
          setIsAuthError(true);
          setListError(err.detail);
        } else if (err instanceof ApiError && err.status === 429) {
          setAnalysisState('error');
          setAnalysisError(
            'AI analysis rate limit reached. Please wait briefly before retrying.'
          );
        } else if (err instanceof ApiError && err.status === 404) {
          setSelectedId(null);
          setLiveDetail(null);
          setAnalysisState('error');
          setAnalysisError('Hotspot no longer exists. Refreshing hotspot list.');
          void fetchHotspotList();
        } else {
          setAnalysisState('error');
          setAnalysisError(
            err instanceof Error ? err.message : 'Unable to complete root-cause analysis.'
          );
        }
      }
    },
    [analysisState, clearAllLiveData, fetchHotspotList, filters.lookbackDays, isDevPreview, previewMod]
  );

  const handleOpenSignIn = () => {
    window.dispatchEvent(
      new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'SUPERVISOR' } })
    );
  };

  const listData: HotspotListResponse | null = isDevPreview
    ? previewMod?.RECURRENCE_PREVIEW_LIST ?? null
    : liveList;
  const selectedHotspot: RecurringHotspotResult | null = isDevPreview
    ? previewMod && selectedId
      ? previewMod.RECURRENCE_PREVIEW_DETAILS[selectedId] ?? null
      : null
    : liveDetail;

  const departmentOptions = useMemo(
    () =>
      departments.map((d) => ({
        value: d.department_id,
        label: `${d.department_id} — ${d.department_name}`,
      })),
    [departments]
  );

  const categoryOptions = useMemo(
    () =>
      categories
        .filter((c) => !c.sensitive && !c.identity_hiding)
        .map((c) => ({
          value: c.category_id,
          label: `${c.category_id} — ${c.category} (${c.subcategory})`,
        })),
    [categories]
  );

  return (
    <RecurringHotspotsView
      portal={portal}
      listData={listData}
      selectedHotspot={selectedHotspot}
      detailLoading={!isDevPreview && detailLoading}
      detailError={!isDevPreview ? detailError : null}
      analysis={analysis}
      analysisState={analysisState}
      analysisError={analysisError}
      filters={filters}
      onFilterChange={setFilters}
      onSelectHotspot={(id) => void handleSelectHotspot(id)}
      onClearSelection={() => {
        detailAbortRef.current?.abort();
        analyzeAbortRef.current?.abort();
        setSelectedId(null);
        setLiveDetail(null);
        setDetailError(null);
        setAnalysis(null);
        setAnalysisState('idle');
        setAnalysisError(null);
      }}
      onAnalyze={(id) => void handleAnalyze(id)}
      onRefresh={!isDevPreview ? () => void fetchHotspotList() : undefined}
      onRetry={!isDevPreview ? () => void fetchHotspotList() : undefined}
      onSignIn={!isDevPreview ? handleOpenSignIn : undefined}
      isLoading={isDevPreview ? !previewMod : listLoading}
      error={!isDevPreview ? listError : null}
      isAuthError={!isDevPreview && isAuthError}
      isUnauthorized={!isDevPreview && !isAuthorizedForPortal}
      isDepartmentLocked={isDepartmentLocked}
      lockedDepartmentId={
        isDevPreview && portal === 'department' ? 'D002 (Preview)' : lockedDepartmentId
      }
      departmentOptions={departmentOptions}
      categoryOptions={categoryOptions}
      isDevPreview={isDevPreview}
      integrationPending={false}
      baseRoute={isDevPreview ? `/dev-preview/${portal}/dashboard` : `/${portal}/dashboard`}
    />
  );
}
