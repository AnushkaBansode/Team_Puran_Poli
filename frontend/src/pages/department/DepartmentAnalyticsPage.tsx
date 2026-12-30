import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { GitMerge, Sparkles } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getCachedStaffSession,
  getEffectiveStaffRole,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { DepartmentRecord, GrievanceCase } from '../../types/grievance';
import { AiRecommendationTag, RiskBadge, StatusChip } from '../../components/common/StatusBadges';
import {
  Breadcrumbs,
  ChartCard,
  DonutBreakdownChart,
  ErrorState,
  HorizontalBarChart,
  LoadingSkeleton,
} from '../../components/ui';

export function DepartmentAnalyticsPage() {
  const { t } = useLanguage();
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [deptId, setDeptId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const officerSession = getCachedStaffSession('OFFICER');
  const supervisorSession = getCachedStaffSession('SUPERVISOR');
  const lockedDeptId = supervisorSession?.departmentId || officerSession?.departmentId || null;

  const load = async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['SUPERVISOR', 'OFFICER']);
      const [deptRows, rows] = await Promise.all([
        grievanceService.listDepartments().catch(() => [] as DepartmentRecord[]),
        grievanceService.listGrievances({ limit: 100 }, role),
      ]);
      setDepartments(deptRows);
      setCases(rows);
      if (lockedDeptId) setDeptId(lockedDeptId);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setIsAuthError(true);
        setError(err.detail);
      } else {
        setError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const onAuthChanged = () => void load();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scoped = useMemo(() => {
    const active = lockedDeptId ?? deptId;
    return active ? cases.filter((c) => c.department_id === active) : cases;
  }, [cases, deptId, lockedDeptId]);

  const statusData = useMemo(() => {
    const map = new Map<string, number>();
    scoped.forEach((c) => map.set(c.status, (map.get(c.status) ?? 0) + 1));
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [scoped]);

  const urgencyData = useMemo(() => {
    const map = new Map<string, number>();
    scoped.forEach((c) => map.set(c.urgency.toUpperCase(), (map.get(c.urgency.toUpperCase()) ?? 0) + 1));
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [scoped]);

  const talukaData = useMemo(() => {
    const map = new Map<string, number>();
    scoped.forEach((c) => {
      const k = c.broad_location_taluka || 'Unspecified';
      map.set(k, (map.get(k) ?? 0) + 1);
    });
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [scoped]);

  const categoryData = useMemo(() => {
    const map = new Map<string, number>();
    scoped.forEach((c) => {
      const k = c.category_label || 'Unresolved';
      map.set(k, (map.get(k) ?? 0) + 1);
    });
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
  }, [scoped]);

  const highRiskPredictions = useMemo(
    () =>
      scoped.filter(
        (c) =>
          !['RESOLVED', 'CLOSED'].includes(c.status) &&
          ['HIGH', 'CRITICAL'].includes(c.sla_prediction.risk_band)
      ),
    [scoped]
  );

  const duplicateClusterCases = useMemo(
    () => scoped.filter((c) => Boolean(c.root_incident_id) || c.duplicate_candidates.length > 0),
    [scoped]
  );

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.department.name, to: '/department/dashboard' },
          { label: t.portals.department.nav.analytics },
        ]}
      />

      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
            {t.departmentPortal.analyticsTitle}
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {t.departmentPortal.analyticsSubtitle}
          </p>
        </div>

        <select
          aria-label={t.departmentPortal.scopeFilterLabel}
          value={lockedDeptId ?? deptId}
          disabled={Boolean(lockedDeptId)}
          onChange={(e) => setDeptId(e.target.value)}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] disabled:bg-slate-100 disabled:text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        >
          <option value="">{t.ui.allDepartments}</option>
          {departments.map((d) => (
            <option key={d.department_id} value={d.department_id}>
              {d.department_id} — {d.department_name}
            </option>
          ))}
        </select>
      </header>

      {loading ? (
        <LoadingSkeleton variant="detail" />
      ) : error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void load()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'SUPERVISOR' } })
            )
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartCard title={t.departmentPortal.statusBreakdown} badge={`${scoped.length}`}>
              <DonutBreakdownChart data={statusData} centerLabel={t.ui.items} />
            </ChartCard>
            <ChartCard title={t.departmentPortal.urgencyBreakdown}>
              <HorizontalBarChart data={urgencyData} />
            </ChartCard>
            <ChartCard title={t.departmentPortal.talukaBreakdown}>
              <HorizontalBarChart data={talukaData} />
            </ChartCard>
            <ChartCard title={t.departmentPortal.categoryBreakdown}>
              <HorizontalBarChart data={categoryData} />
            </ChartCard>
          </div>

          {/* Supervisory AI Intelligence (Explicitly Framed Advisory vs Facts) */}
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                <Sparkles className="h-4 w-4 text-[#6554D0]" aria-hidden="true" />
                <span>Department AI Advisory Signals (SLA Risk & Duplicate Clusters)</span>
              </h2>
              <AiRecommendationTag />
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  High-Risk SLA Breach Predictions ({highRiskPredictions.length})
                </h3>
                {highRiskPredictions.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.common.noData}</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {highRiskPredictions.slice(0, 5).map((c) => (
                      <li
                        key={c.grievance_id}
                        className="rounded-lg border border-slate-200 bg-[#F8F7F4] p-3 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link
                            to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                            className="font-mono font-bold text-[#0F172A] hover:underline dark:text-violet-300"
                          >
                            {c.public_reference}
                          </Link>
                          <div className="flex items-center gap-1.5">
                            <RiskBadge band={c.sla_prediction.risk_band} />
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              {Math.round(c.sla_prediction.predicted_risk * 100)}%
                            </span>
                          </div>
                        </div>
                        <p className="mt-1 text-slate-600 dark:text-slate-300">
                          {c.sla_prediction.recommended_action}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Duplicate & Root Incident Indicators ({duplicateClusterCases.length})
                </h3>
                {duplicateClusterCases.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.common.noData}</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {duplicateClusterCases.slice(0, 5).map((c) => (
                      <li
                        key={c.grievance_id}
                        className="rounded-lg border border-slate-200 bg-[#F8F7F4] p-3 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link
                            to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                            className="font-mono font-bold text-[#0F172A] hover:underline dark:text-violet-300"
                          >
                            {c.public_reference}
                          </Link>
                          <StatusChip status={c.status} />
                        </div>
                        <p className="mt-1 inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                          <GitMerge className="h-3.5 w-3.5 text-[#6554D0]" />
                          <span>
                            {c.root_incident_id
                              ? `Cluster ${c.root_incident_id}`
                              : `${c.duplicate_candidates.length} similar case(s) flagged`}
                          </span>
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
