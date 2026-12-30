import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import {
  ApiError,
  getCachedStaffSession,
  getEffectiveStaffRole,
  getExplicitStaffSession,
  STAFF_AUTH_CHANGED_EVENT,
  STAFF_AUTH_REQUIRED_EVENT,
} from '../../services/apiClient';
import { grievanceService } from '../../services/grievanceService';
import type { GrievanceCase, HistoricalGrievanceRecord } from '../../types/grievance';
import {
  RiskBadge,
  SensitiveLockBadge,
  SlaStateBadge,
  StatusChip,
} from '../../components/common/StatusBadges';
import {
  Breadcrumbs,
  DataTable,
  ErrorState,
  LoadingSkeleton,
  SearchInput,
  type DataTableColumn,
} from '../../components/ui';

type QuickFilter = 'ALL' | 'HIGH_RISK' | 'AWAITING_CITIZEN' | 'HUMAN_REVIEW';

export function OfficerOverviewPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();

  const [cases, setCases] = useState<GrievanceCase[]>([]);
  const [history, setHistory] = useState<HistoricalGrievanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthError, setIsAuthError] = useState(false);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('ALL');
  const [search, setSearch] = useState('');

  const officerSession = getExplicitStaffSession() ?? getCachedStaffSession('OFFICER');

  const loadQueue = async () => {
    setLoading(true);
    setError(null);
    setIsAuthError(false);
    try {
      const role = getEffectiveStaffRole(['OFFICER', 'SUPERVISOR']);
      const [rows, histRows] = await Promise.all([
        grievanceService.listGrievances({}, role),
        grievanceService.listHistoricalGrievances(10, 0, role).catch(() => [] as HistoricalGrievanceRecord[]),
      ]);
      setCases(rows);
      setHistory(histRows);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setIsAuthError(true);
        setError(
          err.status === 403 ? `${err.detail} — ${t.errors.departmentScopeNotice}` : err.detail
        );
      } else {
        setError(err instanceof Error ? err.message : t.ui.endpointUnavailable);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQueue();
    const onAuthChanged = () => void loadQueue();
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pendingActionCount = cases.filter((c) =>
    ['SUBMITTED', 'TRIAGED', 'ASSIGNED'].includes(c.status)
  ).length;
  const underInvestigationCount = cases.filter((c) =>
    ['HUMAN_REVIEW', 'WAITING_FOR_CITIZEN'].includes(c.status)
  ).length;
  const inProgressCount = cases.filter((c) => c.status === 'IN_PROGRESS').length;
  const resolvedCount = cases.filter((c) => ['RESOLVED', 'CLOSED'].includes(c.status)).length;
  const approachingSlaCount = cases.filter((c) => {
    if (['RESOLVED', 'CLOSED'].includes(c.status)) return false;
    const hrs = c.sla_prediction.remaining_hours;
    return hrs !== null && hrs >= 0 && hrs <= 24;
  }).length;
  const overdueCount = cases.filter(
    (c) =>
      !['RESOLVED', 'CLOSED'].includes(c.status) &&
      c.sla_prediction.remaining_hours !== null &&
      c.sla_prediction.remaining_hours < 0
  ).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (quickFilter === 'HIGH_RISK' && !['HIGH', 'CRITICAL'].includes(c.sla_prediction.risk_band)) {
        return false;
      }
      if (quickFilter === 'AWAITING_CITIZEN' && c.status !== 'WAITING_FOR_CITIZEN') return false;
      if (quickFilter === 'HUMAN_REVIEW' && c.status !== 'HUMAN_REVIEW') return false;
      if (!q) return true;
      return (
        c.public_reference.toLowerCase().includes(q) ||
        c.category_label.toLowerCase().includes(q) ||
        c.department_name.toLowerCase().includes(q) ||
        c.broad_location_locality.toLowerCase().includes(q) ||
        c.broad_location_taluka.toLowerCase().includes(q)
      );
    });
  }, [cases, quickFilter, search]);

  const upcomingDeadlines = useMemo(() => {
    return cases
      .filter((c) => !['RESOLVED', 'CLOSED'].includes(c.status) && c.due_at)
      .sort(
        (a, b) =>
          (a.sla_prediction.remaining_hours ?? 99999) -
          (b.sla_prediction.remaining_hours ?? 99999)
      )
      .slice(0, 5);
  }, [cases]);

  const recentlyUpdated = useMemo(() => {
    return [...cases]
      .sort((a, b) => {
        const aTime = a.status_history[a.status_history.length - 1]?.timestamp ?? a.created_at;
        const bTime = b.status_history[b.status_history.length - 1]?.timestamp ?? b.created_at;
        return new Date(bTime).getTime() - new Date(aTime).getTime();
      })
      .slice(0, 5);
  }, [cases]);

  const recentActivity = useMemo(() => {
    const entries: Array<{
      ref: string;
      status: string;
      note: string;
      timestamp: string;
    }> = [];
    for (const c of cases) {
      const latest = c.status_history[c.status_history.length - 1];
      if (latest) {
        entries.push({
          ref: c.public_reference,
          status: latest.status,
          note: latest.note,
          timestamp: latest.timestamp,
        });
      }
    }
    return entries
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 6);
  }, [cases]);

  const columns: DataTableColumn<GrievanceCase>[] = [
    {
      key: 'ref',
      header: 'Reference ID',
      sortValue: (r) => r.public_reference,
      render: (r) => (
        <span className="font-mono text-xs font-bold text-[#0F172A] dark:text-violet-300">
          {r.public_reference}
        </span>
      ),
    },
    {
      key: 'category',
      header: 'Category & Location',
      sortValue: (r) => r.category_label,
      render: (r) => (
        <div className="max-w-xs">
          <p className="truncate font-semibold text-[#0F172A] dark:text-white">
            {r.category_label}
          </p>
          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
            {r.broad_location_locality || '—'} · {r.broad_location_taluka || 'Nanded'}
          </p>
        </div>
      ),
    },
    {
      key: 'urgency',
      header: 'Priority',
      sortValue: (r) => r.urgency,
      render: (r) => (
        <span
          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
            r.urgency === 'high'
              ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700/50 dark:bg-rose-950/50 dark:text-rose-200'
              : r.urgency === 'medium'
                ? 'border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-700/50 dark:bg-violet-950/50 dark:text-violet-200'
                : 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
          }`}
        >
          {r.urgency}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (r) => r.status,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusChip status={r.status} />
          {r.sensitive && <SensitiveLockBadge />}
        </div>
      ),
    },
    {
      key: 'sla',
      header: 'SLA Status',
      sortValue: (r) => r.sla_prediction.predicted_risk,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <SlaStateBadge
            remainingHours={r.sla_prediction.remaining_hours}
            riskBand={r.sla_prediction.risk_band}
          />
          <RiskBadge band={r.sla_prediction.risk_band} />
        </div>
      ),
    },
    {
      key: 'due',
      header: 'Remaining',
      sortValue: (r) => r.sla_prediction.remaining_hours ?? 99999,
      render: (r) => {
        const hrs = r.sla_prediction.remaining_hours;
        if (hrs === null) return <span className="text-xs text-slate-500">—</span>;
        if (hrs < 0) {
          return (
            <span className="text-xs font-bold text-rose-700 dark:text-rose-300">
              {Math.abs(hrs).toFixed(1)}h overdue
            </span>
          );
        }
        return (
          <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
            {hrs.toFixed(1)}h left
          </span>
        );
      },
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <Link
          to={`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] transition hover:border-violet-600 hover:text-[#6554D0] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <span>Open</span>
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  const metrics = [
    { label: t.officerPortal.kpiTotal, value: cases.length, border: 'border-l-[#0F172A]' },
    { label: 'Pending Action', value: pendingActionCount, border: 'border-l-violet-600' },
    { label: 'Under Review / Info', value: underInvestigationCount, border: 'border-l-slate-500' },
    { label: t.officerPortal.kpiInProgress, value: inProgressCount, border: 'border-l-sky-700' },
    { label: 'Resolved', value: resolvedCount, border: 'border-l-[#6554D0]' },
    { label: 'Approaching SLA', value: approachingSlaCount, border: 'border-l-violet-500' },
    { label: 'Overdue', value: overdueCount, border: 'border-l-rose-600' },
  ];

  return (
    <div className="space-y-5">
      <Breadcrumbs
        items={[{ label: t.portals.officer.name }, { label: t.portals.officer.nav.dashboard }]}
      />

      {/* Compact Operational Header */}
      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#6554D0] dark:text-violet-300">
                {t.portalHeroes.officerHeading}
              </span>
              {officerSession?.departmentId && (
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  Authorized Department Scope: {officerSession.departmentId}
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl dark:text-white">
              {t.officer.pageTitle}
            </h1>
            <p className="text-xs text-slate-600 sm:text-sm dark:text-slate-300">
              {t.officerPortal.dashboardSubtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/officer/assigned-grievances?view=escalations"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-violet-600" aria-hidden="true" />
              <span>{t.portals.officer.nav.escalations}</span>
            </Link>
            <Link
              to="/officer/assigned-grievances"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#6554D0] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5141B8]"
            >
              <span>{t.portals.officer.nav.assigned}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      {/* Restrained Overdue SLA Notice */}
      {overdueCount > 0 && !loading && !error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 border-l-4 border-l-rose-600 bg-white px-4 py-3 text-xs font-semibold text-rose-900 shadow-xs dark:border-rose-800/50 dark:bg-[#111C33] dark:text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>
              {overdueCount} grievance(s) in your active queue have exceeded their SLA deadline and require priority action.
            </span>
          </div>
          <Link
            to="/officer/assigned-grievances?view=escalations"
            className="text-xs font-bold text-rose-700 hover:underline dark:text-rose-300"
          >
            Inspect Overdue Queue →
          </Link>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton variant="cards" />
      ) : error ? (
        <ErrorState
          message={error}
          isAuthError={isAuthError}
          onRetry={() => void loadQueue()}
          onSignIn={() =>
            window.dispatchEvent(
              new CustomEvent(STAFF_AUTH_REQUIRED_EVENT, { detail: { role: 'OFFICER' } })
            )
          }
        />
      ) : (
        <>
          {/* Compact 7-Metric Operational Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {metrics.map((m) => (
              <div
                key={m.label}
                className={`rounded-xl border border-slate-200 border-l-4 ${m.border} bg-white px-3.5 py-3 shadow-xs dark:border-slate-800 dark:bg-[#111C33]`}
              >
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {m.label}
                </p>
                <p className="mt-1 text-xl font-bold text-[#0F172A] dark:text-white">{m.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Primary Queue Column */}
            <div className="space-y-5 lg:col-span-8">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    My Priority Queue
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['ALL', 'HIGH_RISK', 'AWAITING_CITIZEN', 'HUMAN_REVIEW'] as QuickFilter[]).map(
                      (key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setQuickFilter(key)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                            quickFilter === key
                              ? 'bg-[#0F172A] text-white dark:bg-violet-700'
                              : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {key === 'ALL'
                            ? t.officer.filterAll
                            : key === 'HIGH_RISK'
                              ? t.officer.filterHighRisk
                              : key === 'AWAITING_CITIZEN'
                                ? t.officerPortal.kpiClarification
                                : t.reviewer.pageTitle}
                        </button>
                      )
                    )}
                  </div>
                </div>
                <SearchInput value={search} onChange={setSearch} className="w-full" />
              </div>

              {cases.some((c) => c.sensitive) && (
                <div className="flex items-center gap-2.5 rounded-xl border border-violet-200 bg-violet-50/80 px-4 py-3 text-xs text-violet-950 dark:border-violet-700/40 dark:bg-violet-950/35 dark:text-violet-100">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300" />
                  <span>{t.officerPortal.sensitiveBlockedNotice}</span>
                </div>
              )}

              <DataTable
                data={filtered}
                columns={columns}
                rowKey={(r) => r.grievance_id}
                pageSize={10}
                initialSortKey="due"
                initialSortDir="asc"
                onRowClick={(r) =>
                  navigate(`/officer/grievance-details/${encodeURIComponent(r.public_reference)}`)
                }
              />

              {/* Recently Updated Grievances */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  Recently Updated Grievances
                </h2>
                {recentlyUpdated.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                    {recentlyUpdated.map((c) => (
                      <li key={c.grievance_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                        <div className="min-w-0 flex items-center gap-2.5">
                          <Link
                            to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                            className="font-mono font-bold text-[#0F172A] hover:text-[#6554D0] hover:underline dark:text-violet-300"
                          >
                            {c.public_reference}
                          </Link>
                          <StatusChip status={c.status} />
                          <span className="truncate text-slate-600 dark:text-slate-300">
                            {c.category_label}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(
                            c.status_history[c.status_history.length - 1]?.timestamp ?? c.created_at
                          ).toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Operational Sidebar Column: Deadlines, Activity & Permitted Archive */}
            <div className="space-y-5 lg:col-span-4">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="mb-3 flex items-center gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <Clock className="h-4 w-4 text-violet-600 dark:text-violet-300" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Upcoming SLA Deadlines
                  </h2>
                </div>
                {upcomingDeadlines.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
                ) : (
                  <ul className="space-y-2.5">
                    {upcomingDeadlines.map((c) => {
                      const hrs = c.sla_prediction.remaining_hours;
                      const isOver = hrs !== null && hrs < 0;
                      return (
                        <li
                          key={c.grievance_id}
                          className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Link
                              to={`/officer/grievance-details/${encodeURIComponent(c.public_reference)}`}
                              className="font-mono font-bold text-[#0F172A] hover:underline dark:text-violet-300"
                            >
                              {c.public_reference}
                            </Link>
                            <span
                              className={`font-semibold ${
                                isOver
                                  ? 'text-rose-700 dark:text-rose-300'
                                  : 'text-[#6554D0] dark:text-violet-300'
                              }`}
                            >
                              {hrs === null
                                ? '—'
                                : isOver
                                  ? `${Math.abs(hrs).toFixed(1)}h overdue`
                                  : `${hrs.toFixed(1)}h left`}
                            </span>
                          </div>
                          <p className="mt-1 truncate text-[11px] text-slate-600 dark:text-slate-300">
                            {c.category_label}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111C33]">
                <div className="mb-3 flex items-center gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                  <Activity className="h-4 w-4 text-[#6554D0] dark:text-violet-300" aria-hidden="true" />
                  <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                    Recent Activity
                  </h2>
                </div>
                {recentActivity.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.common.noData}</p>
                ) : (
                  <ul className="space-y-2.5">
                    {recentActivity.map((ev, idx) => (
                      <li
                        key={`${ev.ref}-${idx}`}
                        className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#0F172A] dark:text-violet-300">
                            {ev.ref}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">
                            {new Date(ev.timestamp).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                          {ev.note}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {history.length > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5 text-xs dark:border-slate-800 dark:bg-[#111C33]">
                  <p className="font-bold text-[#0F172A] dark:text-white">
                    {t.adminPortal.historicalArchiveTitle}
                  </p>
                  <div className="space-y-2">
                    {history.slice(0, 5).map((h) => (
                      <div
                        key={h.grievance_id}
                        className="rounded-lg border border-slate-200/80 bg-[#F8F7F4] p-2.5 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <span className="font-mono font-bold text-[#0F172A] dark:text-violet-300">
                          {h.grievance_id}
                        </span>
                        <p className="mt-0.5 truncate text-slate-600 dark:text-slate-300">
                          {h.category} · {h.broad_location_taluka}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
