import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, Sparkles } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { GrievanceCase, HistoricalGrievanceRecord } from '../../types/grievance';
import { AiRecommendationTag, RiskBadge } from '../../components/common/StatusBadges';
import {
  Breadcrumbs,
  ChartCard,
  DataTable,
  DonutBreakdownChart,
  ErrorState,
  HorizontalBarChart,
  LoadingSkeleton,
  UnavailableBanner,
  type DataTableColumn,
} from '../../components/ui';

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerCsvDownload(filename: string, headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>) {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function AdminAnalyticsPage() {
  const { t } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('view') === 'reports' ? 'reports' : 'analytics';

  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [history, setHistory] = useState<HistoricalGrievanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const [liveCases, histRows] = await Promise.all([
        grievanceService.listGrievances({ limit: 100 }, 'SUPERVISOR'),
        grievanceService.listHistoricalGrievances({ limit: 50, offset: 0 }, 'SUPERVISOR').catch(
          () => [] as HistoricalGrievanceRecord[]
        ),
      ]);
      setCases(liveCases);
      setHistory(histRows);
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
  }, [t.ui.endpointUnavailable]);

  useEffect(() => {
    void load();
    const onAuthChanged = () => void load();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
  }, [load]);

  const statusData = useMemo(() => {
    const map = new Map<string, number>();
    cases.forEach((c) => map.set(c.status, (map.get(c.status) ?? 0) + 1));
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [cases]);

  const riskData = useMemo(() => {
    const map = new Map<string, number>();
    cases.forEach((c) =>
      map.set(c.sla_prediction.risk_band, (map.get(c.sla_prediction.risk_band) ?? 0) + 1)
    );
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [cases]);

  const priorityData = useMemo(() => {
    const map = new Map<string, number>();
    cases.forEach((c) => map.set(c.urgency.toUpperCase(), (map.get(c.urgency.toUpperCase()) ?? 0) + 1));
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [cases]);

  const talukaData = useMemo(() => {
    const map = new Map<string, number>();
    cases.forEach((c) => {
      const key = c.broad_location_taluka || 'Unspecified';
      map.set(key, (map.get(key) ?? 0) + 1);
    });
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value);
  }, [cases]);

  const deptData = useMemo(() => {
    const map = new Map<string, number>();
    cases.forEach((c) => {
      const key = c.department_name || c.department_id || 'Unassigned';
      map.set(key, (map.get(key) ?? 0) + 1);
    });
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
  }, [cases]);

  const resolutionTrendData = useMemo(() => {
    const map = new Map<string, number>();
    cases
      .filter((c) => c.status === 'RESOLVED' || c.status === 'CLOSED')
      .forEach((c) => {
        const day = (c.resolved_at || c.created_at).slice(0, 10);
        map.set(day, (map.get(day) ?? 0) + 1);
      });
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-8)
      .map(([label, value]) => ({ label, value }));
  }, [cases]);

  const highRiskPredictions = useMemo(
    () =>
      cases.filter(
        (c) =>
          c.status !== 'RESOLVED' &&
          c.status !== 'CLOSED' &&
          ['HIGH', 'CRITICAL'].includes(c.sla_prediction?.risk_band ?? 'LOW')
      ),
    [cases]
  );

  const slaComplianceStats = useMemo(() => {
    const total = cases.length;
    const within = cases.filter((c) => !c.sla_prediction?.is_overdue).length;
    const resolved = cases.filter((c) => c.status === 'RESOLVED' || c.status === 'CLOSED').length;
    return {
      total,
      withinPct: total > 0 ? Math.round((within / total) * 100) : 100,
      resolvedPct: total > 0 ? Math.round((resolved / total) * 100) : 0,
    };
  }, [cases]);

  const handleExportCasesCsv = () => {
    triggerCsvDownload(
      'mastermind-district-grievances-report.csv',
      [
        'Reference',
        'Department',
        'Category',
        'Taluka',
        'Priority',
        'Status',
        'Assignee',
        'SLA Risk',
        'Predicted Risk %',
        'Created At',
      ],
      cases.map((c) => [
        c.public_reference,
        c.department_name || c.department_id,
        c.category_label,
        c.broad_location_taluka,
        c.urgency,
        c.status,
        c.assignee_id || 'Unassigned',
        c.sla_prediction?.risk_band ?? 'LOW',
        Math.round((c.sla_prediction?.predicted_risk ?? 0) * 100),
        c.created_at,
      ])
    );
  };

  const handleExportDeptCsv = () => {
    const map = new Map<string, { name: string; total: number; resolved: number; overdue: number }>();
    cases.forEach((c) => {
      const id = c.department_id || 'UNASSIGNED';
      const cur = map.get(id) ?? {
        name: c.department_name || id,
        total: 0,
        resolved: 0,
        overdue: 0,
      };
      cur.total += 1;
      if (c.status === 'RESOLVED' || c.status === 'CLOSED') cur.resolved += 1;
      if (c.sla_prediction?.is_overdue) cur.overdue += 1;
      map.set(id, cur);
    });
    triggerCsvDownload(
      'mastermind-department-summary-report.csv',
      ['Department ID', 'Department Name', 'Total Cases', 'Resolved', 'Overdue'],
      Array.from(map.entries()).map(([id, row]) => [id, row.name, row.total, row.resolved, row.overdue])
    );
  };

  const historyCols: DataTableColumn<HistoricalGrievanceRecord>[] = [
    {
      key: 'id',
      header: 'Historical ID',
      sortValue: (r) => r.grievance_id,
      render: (r) => (
        <span className="font-mono text-xs font-semibold text-[#6554D0] dark:text-violet-300">
          {r.grievance_id}
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortValue: (r) => r.category,
      render: (r) => <span className="text-xs font-medium">{r.category}</span>,
    },
    {
      key: 'taluka',
      header: 'Taluka / Locality',
      sortValue: (r) => r.broad_location_taluka,
      render: (r) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {r.broad_location_taluka} · {r.broad_location_locality}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Outcome Status',
      sortValue: (r) => r.status,
      render: (r) => <span className="text-xs font-semibold">{r.status}</span>,
    },
    {
      key: 'origin',
      header: 'Origin',
      render: (r) => (
        <span className="rounded bg-violet-100 px-2 py-0.5 text-[10px] font-bold uppercase text-violet-800">
          {r.data_origin || 'synthetic'}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: t.portals.admin.name, to: '/admin/dashboard' },
          {
            label:
              activeTab === 'reports'
                ? t.portals.admin.nav.reports
                : t.portals.admin.nav.analytics,
          },
        ]}
      />

      <header className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A] dark:text-white">
              {t.adminPortal.analyticsTitle}
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {t.departmentPortal.analyticsSubtitle}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-lg bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-900">
              SLA Compliance: {slaComplianceStats.withinPct}%
            </span>
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-[#0F172A]">
              Resolution Rate: {slaComplianceStats.resolvedPct}%
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'analytics'
                  ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {t.portals.admin.nav.analytics}
            </button>
            <button
              type="button"
              onClick={() => setSearchParams({ view: 'reports' })}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'reports'
                  ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {t.portals.admin.nav.reports}
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={cases.length === 0}
              onClick={handleExportCasesCsv}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#6554D0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5141B8] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Grievances CSV
            </button>
            <button
              type="button"
              disabled={cases.length === 0}
              onClick={handleExportDeptCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Export Department CSV
            </button>
          </div>
        </div>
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
            <ChartCard title={t.departmentPortal.statusBreakdown} badge={`${cases.length}`}>
              <DonutBreakdownChart data={statusData} centerLabel="Live" />
            </ChartCard>
            <ChartCard title="SLA Risk Distribution">
              <DonutBreakdownChart data={riskData} centerLabel="SLA" />
            </ChartCard>
            <ChartCard title={t.adminPortal.departmentCompareTitle}>
              <HorizontalBarChart data={deptData} />
            </ChartCard>
            <ChartCard title={t.adminPortal.districtMapTitle}>
              <HorizontalBarChart data={talukaData} />
            </ChartCard>
            <ChartCard title="Priority Distribution">
              <DonutBreakdownChart data={priorityData} centerLabel="Priority" />
            </ChartCard>
            <ChartCard title="Resolution Trends (Recent Dates)">
              <HorizontalBarChart data={resolutionTrendData} />
            </ChartCard>
          </div>

          {/* Explainable District AI Intelligence */}
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F172A] dark:text-white">
                <Sparkles className="h-4 w-4 text-[#6554D0]" />
                <span>District AI Intelligence & Explainable SLA Predictions</span>
              </h2>
              <AiRecommendationTag />
            </div>

            {highRiskPredictions.length === 0 ? (
              <p className="text-xs text-slate-500">{t.common.noData}</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {highRiskPredictions.slice(0, 6).map((c) => (
                  <div
                    key={c.grievance_id}
                    className="rounded-lg border border-slate-200 bg-[#F8F7F4] p-3 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Link
                        to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                        className="font-mono font-bold text-[#6554D0] hover:underline"
                      >
                        {c.public_reference}
                      </Link>
                      <div className="flex items-center gap-1.5">
                        <RiskBadge band={c.sla_prediction.risk_band} />
                        <span className="font-semibold">
                          {Math.round(c.sla_prediction.predicted_risk * 100)}%
                        </span>
                      </div>
                    </div>
                    <p className="font-medium text-[#0F172A] dark:text-white">
                      {c.department_name} · {c.category_label}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300">
                      {c.sla_prediction.recommended_action}
                    </p>
                    {c.explainability?.priority_sla_reason && (
                      <p className="text-[11px] text-slate-500">
                        Explanation: {c.explainability.priority_sla_reason}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
            <UnavailableBanner
              title={t.adminPortal.historicalArchiveTitle}
              detail={t.adminPortal.historicalArchiveNote}
            />
            <DataTable
              data={history}
              columns={historyCols}
              rowKey={(r) => r.grievance_id}
              pageSize={10}
            />
          </section>
        </>
      )}
    </div>
  );
}
